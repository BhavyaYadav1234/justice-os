import type Database from "better-sqlite3";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { rateLimitStore } from "../db/rateLimitStore.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { loadSampleCase } from "../seed/sampleCase.js";
import { pdfUpload } from "../security/pdfUpload.js";
import { parseCalendarDate, validateChronology } from "../engines/chronologyValidator.js";
import { reconcileFinances } from "../engines/financialReconciler.js";
import { readCaseAuditPage, recordCaseAction } from "../db/caseAudit.js";
import { createCaseDeletion } from "../db/caseDeletion.js";
import { createUploadStorage, resolveCaseFile } from "../security/caseStorage.js";
import { createWorkBudget } from "../security/workBudget.js";
import { extractPdfs } from "../security/pdfExtraction.js";
import { authenticatedUser } from "./auth.js";
import { registerCaseAnalysis } from "./caseAnalysis.js";

const indiaDate = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
});

const kinds = z.array(z.enum(["rejection_notice", "policy", "supporting"]));
const auditPageSize = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().positive());
const auditPage = z.strictObject({
  before: auditPageSize.optional(),
  limit: auditPageSize.pipe(z.number().max(100)).optional(),
});
const integerPaise = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative());
const claim = z.strictObject({
  kind: z.unknown().optional(),
  institution: z.string().trim().min(1).max(150),
  desiredOutcome: z.string().trim().min(1).max(500),
  claimAmountPaise: integerPaise.pipe(z.number().positive()),
  disputedAmountPaise: integerPaise,
  rejectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => parseCalendarDate(date) !== null),
  analyze: z.enum(["true", "false"]),
});

export function caseRoutes(db: Database.Database, uploadsDirectory: string, secret: string | Buffer) {
  const router = Router();
  const deleteCase = createCaseDeletion(db, uploadsDirectory);
  const persist = createUploadStorage(db, uploadsDirectory);
  const budget = createWorkBudget(2);
  const limitUploads = rateLimit({
    store: rateLimitStore(db, "upload"),
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (request) => authenticatedUser(request).id,
    message: { error: "Too many upload requests. Try again later." },
  });
  router.param("caseId", (request, response, next, caseId: string) => {
    const row = db.prepare<[string], { user_id: string | null }>(
      "SELECT user_id FROM cases WHERE id = ?",
    ).get(caseId);
    if (!row?.user_id) {
      response.sendStatus(404);
      return;
    }
    if (row.user_id !== authenticatedUser(request).id) {
      response.sendStatus(403);
      return;
    }
    next();
  });

  router.post("/load-sample", (request, response) => {
    const sample = db.transaction(() => {
      const result = loadSampleCase(db, authenticatedUser(request).id);
      recordCaseAction(db, result.id, authenticatedUser(request).id, "demo_loaded");
      return result;
    }).immediate();
    response.json(sample);
  });

  router.get("/:caseId/audit-log", (request, response) => {
    const page = auditPage.safeParse(request.query);
    if (!page.success) {
      response.status(400).json({ error: "Invalid audit trail page." });
      return;
    }
    response.json(readCaseAuditPage(db, request.params.caseId, page.data.limit ?? 25, page.data.before));
  });

  router.delete("/:caseId", (request, response) => {
    const result = deleteCase(request.params.caseId, authenticatedUser(request).id);
    if (result === "missing") response.sendStatus(404);
    else if (result === "pending") response.status(202).json({ cleanupPending: true });
    else response.sendStatus(204);
  });

  router.get("/:caseId/documents/:documentId", (request, response, next) => {
    const document = db.prepare<[string, string], { filename: string; storage_path: string }>(`
      SELECT filename, storage_path FROM documents WHERE case_id = ? AND id = ? AND storage_path IS NOT NULL
    `).get(request.params.caseId, request.params.documentId);
    const file = document && resolveCaseFile(uploadsDirectory, request.params.caseId, document.storage_path);
    if (!document || !file) {
      response.sendStatus(404);
      return;
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    const caseId = request.params.caseId;
    const actorUserId = authenticatedUser(request).id;
    response.download(file, document.filename, (error) => {
      if (error) {
        next(error);
        return;
      }
      if (request.method !== "GET" || ![200, 206].includes(response.statusCode)) return;
      try {
        recordCaseAction(db, caseId, actorUserId, "document_downloaded");
      } catch {
        console.error("Could not record case document download");
      }
    });
  });

  registerCaseAnalysis(router, db, uploadsDirectory, budget, secret);

  router.post("/", limitUploads, budget.acquire, pdfUpload, budget.run(async (request, response, signal) => {
    const form = claim.safeParse(request.body);
    const documentKinds = kinds.safeParse(request.body?.kind === undefined ? []
      : [request.body.kind].flat());
    const files = Array.isArray(request.files) ? request.files : [];
    if (!form.success || !documentKinds.success || !files.length ||
      documentKinds.data.length !== files.length || !documentKinds.data.includes("rejection_notice") ||
      form.data.disputedAmountPaise > form.data.claimAmountPaise) {
      response.status(400).json({ error: "Check the case details and include at least one rejection notice." });
      return;
    }

    const { institution, desiredOutcome, claimAmountPaise, disputedAmountPaise, rejectionDate, analyze } = form.data;
    const actor = authenticatedUser(request).id;
    const amounts = { claimedPaise: claimAmountPaise, disputedPaise: disputedAmountPaise };
    const financialComparison = reconcileFinances(amounts);
    const parts = new Map(indiaDate.formatToParts(new Date()).map(({ type, value }) => [type, value]));
    const asOf = [parts.get("year"), parts.get("month"), parts.get("day")].join("-");
    const chronology = validateChronology({ rejection: rejectionDate }, { asOf });
    const extracted = await extractPdfs(files.map((file) => file.buffer), signal);
    signal.throwIfAborted();
    const id = `JOS-${randomUUID()}`;
    const analysisAvailable = Boolean(process.env.OPENAI_API_KEY);
    const result = persist(id, files.map((file) => file.buffer), (paths) => {
      signal.throwIfAborted();
      db.prepare(`
        INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, disputed_amount_paise, desired_outcome)
        VALUES (?, ?, 'Medical reimbursement', ?, ?, ?, ?)
      `).run(id, actor, institution, claimAmountPaise, disputedAmountPaise, desiredOutcome);
      recordCaseAction(db, id, actor, "case_created");
      const roundId = db.prepare(`
        INSERT INTO rejection_rounds (case_id, round_number, rejection_date) VALUES (?, 1, ?)
      `).run(id, rejectionDate).lastInsertRowid;
      const insertDocument = db.prepare(`
        INSERT INTO documents (case_id, rejection_round_id, kind, filename, storage_path, page_count)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const documents = files.map((file, index) => {
        const parsed = extracted[index];
        const kind = documentKinds.data[index];
        const path = paths[index];
        if (!parsed || !kind || !path) throw new Error("Incomplete upload");
        const docId = String(insertDocument.run(id, roundId, kind, file.originalname, path, parsed.pageCount).lastInsertRowid);
        recordCaseAction(db, id, actor, "document_uploaded");
        return { ...parsed, id: docId, filename: file.originalname, kind, roundNumber: 1,
          pdfUrl: `/api/cases/${id}/documents/${docId}` };
      });
      if (analyze === "true" && !analysisAvailable) recordCaseAction(db, id, actor, "analysis_unavailable");
      return {
        id, institution, desiredOutcome, claimAmountPaise, disputedAmountPaise,
        category: "Medical reimbursement", isSynthetic: false, requiresHumanReview: true,
        rounds: [{ roundNumber: 1, rejectionDate, submittedAt: null, correctiveAction: null, objections: [] }],
        documents, evidenceMappings: [], replay: [], financialComparison, chronology, analysisAvailable,
        analysisMessage: analysisAvailable ? "Documents saved. Review a redacted preview before automated analysis."
          : "Documents saved. Objections and evidence still need review.",
      };
    });
    response.status(201).json(result);
  }));

  return router;
}
