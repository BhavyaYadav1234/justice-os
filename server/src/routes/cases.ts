import type Database from "better-sqlite3";
import { Router, type Request } from "express";
import { rateLimit } from "express-rate-limit";
import { rateLimitStore } from "../db/rateLimitStore.js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { loadSampleCase } from "../seed/sampleCase.js";
import { pdfUpload } from "../security/pdfUpload.js";
import { parseCalendarDate } from "../engines/chronologyValidator.js";
import { readCase, ownedCase, saveRoundResult } from "../db/caseResults.js";
import { saveAnalysis, type StoredDocument } from "../db/analysisResults.js";
import { analyzePdfText } from "../ai/heuristicAnalysis.js";
import { prepareAnalysisDocuments } from "../ai/rejectionPipeline.js";
import { quarantineUserId } from "../db/schema.js";
import { HttpError } from "../security/httpError.js";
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
const roundInput = z.strictObject({
  kind: z.unknown().optional(),
  approvedAmountPaise: integerPaise.optional(),
  rejectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => parseCalendarDate(date) !== null),
});
const nextRound = roundInput.extend({
  requestId: z.uuid().optional(),
  expectedRound: integerPaise.pipe(z.number().positive()).optional(),
});
const claim = roundInput.extend({
  analyze: z.enum(["true", "false"]).optional(),
  category: z.string().trim().min(1).max(100).default("Medical reimbursement"),
  institution: z.string().trim().min(1).max(150),
  desiredOutcome: z.string().trim().min(1).max(500).default("Review the reimbursement determination"),
  claimAmountPaise: integerPaise.pipe(z.number().positive()),
  disputedAmountPaise: integerPaise.optional(),
}).refine(({ approvedAmountPaise, disputedAmountPaise, claimAmountPaise }) =>
  (approvedAmountPaise !== undefined || disputedAmountPaise !== undefined) &&
  (disputedAmountPaise === undefined || disputedAmountPaise <= claimAmountPaise));

function uploadedDocuments(request: Pick<Request, "body" | "files">) {
  const documentKinds = kinds.safeParse(request.body?.kind === undefined ? [] : [request.body.kind].flat());
  const files = Array.isArray(request.files) ? request.files : [];
  if (!documentKinds.success || documentKinds.data.length !== files.length ||
      !documentKinds.data.includes("rejection_notice")) {
    throw new HttpError(400, "Include at least one PDF marked as a rejection notice and a role for each PDF.");
  }
  const roles = documentKinds.data;
  return files.map((file, index) => ({ file, kind: roles[index] }));
}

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
    const row = db.prepare<[string], { user_id: string }>(
      "SELECT user_id FROM cases WHERE id = ?",
    ).get(caseId);
    if (!row || row.user_id === quarantineUserId) {
      response.sendStatus(404);
      return;
    }
    if (row.user_id !== authenticatedUser(request).id) {
      response.sendStatus(403);
      return;
    }
    next();
  });

  router.get("/", (request, response) => {
    const query = z.strictObject({
      before: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\|[A-Za-z0-9-]{1,128}$/).optional(),
    }).safeParse(request.query);
    if (!query.success) throw new HttpError(400, "Invalid case list page.");
    const [createdAt, caseId] = query.data.before?.split("|") ?? [];
    const rows = db.prepare<{
      actor: string; createdAt: string | null; caseId: string | null;
    }, { id: string; category: string; institution: string; isSynthetic: number; createdAt: string }>(`
      SELECT id, category, institution, is_synthetic AS isSynthetic, created_at AS createdAt
      FROM cases WHERE user_id = @actor AND (@createdAt IS NULL OR (created_at, id) < (@createdAt, @caseId))
      ORDER BY created_at DESC, id DESC LIMIT 21
    `).all({ actor: authenticatedUser(request).id, createdAt: createdAt ?? null, caseId: caseId ?? null });
    const last = rows[19];
    response.json({
      cases: rows.slice(0, 20).map(({ createdAt: _createdAt, isSynthetic, ...row }) =>
        ({ ...row, isSynthetic: Boolean(isSynthetic) })),
      nextCursor: rows.length > 20 ? `${last.createdAt}|${last.id}` : null,
    });
  });

  router.post("/load-sample", (request, response) => {
    const sample = db.transaction(() => {
      const result = loadSampleCase(db, authenticatedUser(request).id);
      recordCaseAction(db, result.id, authenticatedUser(request).id, "demo_loaded");
      return result;
    }).immediate();
    response.json(readCase(db, sample.id, authenticatedUser(request).id));
  });

  router.get("/:caseId", (request, response) => {
    const result = db.transaction(() => readCase(db, request.params.caseId, authenticatedUser(request).id))();
    response.json(result);
  });

  router.get("/:caseId/export", (request, response) => {
    const { caseId } = request.params;
    const actor = authenticatedUser(request).id;
    const result = db.transaction(() => {
      const data = readCase(db, caseId, actor);
      if (request.method === "GET") recordCaseAction(db, caseId, actor, "case_exported");
      return data;
    }).immediate();
    response.attachment(`JusticeOS-${caseId}.json`).json(result);
  });

  router.get("/:caseId/audit-log", (request, response) => {
    const page = auditPage.safeParse(request.query);
    if (!page.success) {
      response.status(400).json({ error: "Invalid audit trail page." });
      return;
    }
    response.json(readCaseAuditPage(db, request.params.caseId, authenticatedUser(request).id, page.data.limit ?? 25, page.data.before));
  });

  router.delete("/:caseId", (request, response) => {
    const result = deleteCase(request.params.caseId, authenticatedUser(request).id);
    if (result === "missing") response.sendStatus(404);
    else if (result === "pending") response.status(202).json({ cleanupPending: true });
    else response.sendStatus(204);
  });

  router.get<{ caseId: string; documentId: string }>(["/:caseId/documents/:documentId/file", "/:caseId/documents/:documentId"], (request, response, next) => {
    const actorUserId = authenticatedUser(request).id;
    const document = db.prepare<[string, string, string], { filename: string; storage_path: string }>(`
      SELECT d.filename, d.storage_path FROM documents d JOIN cases c ON c.id = d.case_id
      WHERE c.id = ? AND d.id = ? AND c.user_id = ? AND d.storage_path IS NOT NULL
    `).get(request.params.caseId, request.params.documentId, actorUserId);
    const file = document && resolveCaseFile(uploadsDirectory, request.params.caseId, document.storage_path);
    if (!document || !file) {
      response.sendStatus(404);
      return;
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    const caseId = request.params.caseId;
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

  const latestRound = db.prepare<[string], { number: number; date: string; approvedAmountPaise: number | null }>(`
    SELECT r.round_number AS number, r.rejection_date AS date,
      json_extract(s.result_json, '$.financialComparison.approvedPaise') AS approvedAmountPaise
    FROM rejection_rounds r LEFT JOIN round_results s ON s.case_id = r.case_id AND s.round_id = r.id
    WHERE r.case_id = ? ORDER BY r.round_number DESC LIMIT 1
  `);

  function storeRound(
    caseId: string, actor: string, rejectionDate: string, number: number,
    uploads: ReturnType<typeof uploadedDocuments>, extracted: Awaited<ReturnType<typeof extractPdfs>>,
    paths: string[], options?: { approvedAmountPaise?: number; requestId?: string; digest?: string },
  ) {
    const row = ownedCase(db, caseId, actor);
    if (options?.approvedAmountPaise !== undefined) {
      row.approvedAmountPaise = options.approvedAmountPaise;
      row.disputedAmountPaise = null;
    }
    const round = db.prepare<[string, number, string, string | null, string | null], { id: number }>(`
      INSERT INTO rejection_rounds (case_id, round_number, rejection_date, upload_request_id, upload_digest)
      VALUES (?, ?, ?, ?, ?) RETURNING id
    `).get(caseId, number, rejectionDate, options?.requestId ?? null, options?.digest ?? null)!;
    if (number > 1) recordCaseAction(db, caseId, actor, "round_added");
    const insertDocument = db.prepare<[string, number, string, string, string, number], { id: string }>(`
      INSERT INTO documents (case_id, rejection_round_id, kind, filename, storage_path, page_count)
      VALUES (?, ?, ?, ?, ?, ?) RETURNING CAST(id AS TEXT) AS id
    `);
    const insertPage = db.prepare(`
      INSERT INTO document_pages (case_id, document_id, page_number, text) VALUES (?, ?, ?, ?)
    `);
    const documents = uploads.map(({ file, kind }, index): StoredDocument => {
      const parsed = extracted[index];
      const { id } = insertDocument.get(caseId, round.id, kind, file.originalname, paths[index], parsed.pageCount)!;
      for (const { pageNumber, text } of parsed.pages) insertPage.run(caseId, id, pageNumber, text);
      recordCaseAction(db, caseId, actor, "document_uploaded");
      return { id, kind, filename: file.originalname, currentNotice: kind === "rejection_notice", pages: parsed.pages };
    });
    const parts = new Map(indiaDate.formatToParts(new Date()).map(({ type, value }) => [type, value]));
    const evaluationDate = [parts.get("year"), parts.get("month"), parts.get("day")].join("-");
    const reference = { ...round, number, rejectionDate };
    const previewable = process.env.OPENAI_API_KEY && prepareAnalysisDocuments(
      [...documents.filter(({ currentNotice }) => currentNotice), ...documents.filter(({ currentNotice }) => !currentNotice)],
    ).documents.some(({ currentNotice, pages }) => currentNotice && pages.length);
    if (previewable) {
      saveRoundResult(db, row, reference, "pending_review", evaluationDate);
    } else {
      const result = saveAnalysis(db, caseId, actor, reference, documents, analyzePdfText(documents));
      const message = result.objections.length
        ? "Local heuristic analysis. Review the extracted grounds and candidate evidence."
        : "Local heuristic analysis found no recognizable grounds. Review the original notice.";
      saveRoundResult(db, row, reference, "heuristic_fallback", evaluationDate, { ...result, analysisMessage: message });
    }
    return readCase(db, caseId, actor);
  }

  router.post("/", limitUploads, budget.acquire, pdfUpload, budget.run(async (request, response, signal) => {
    const form = claim.safeParse(request.body);
    if (!form.success) throw new HttpError(400, "Check the case details and reimbursement amounts.");
    const uploads = uploadedDocuments(request);
    const files = uploads.map(({ file }) => file.buffer);
    const extracted = await extractPdfs(files, signal);
    signal.throwIfAborted();

    const { category, institution, desiredOutcome, claimAmountPaise, approvedAmountPaise, disputedAmountPaise,
      rejectionDate } = form.data;
    const actor = authenticatedUser(request).id;
    const id = `JOS-${randomUUID()}`;
    const result = persist(id, files, (paths) => {
      db.prepare(`
        INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, approved_amount_paise,
          disputed_amount_paise, desired_outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, actor, category, institution, claimAmountPaise, approvedAmountPaise ?? null,
        disputedAmountPaise ?? null, desiredOutcome);
      recordCaseAction(db, id, actor, "case_created");
      return storeRound(id, actor, rejectionDate, 1, uploads, extracted, paths);
    });
    response.status(201).json(result);
  }));

  router.post("/:caseId/rounds", limitUploads, budget.acquire, pdfUpload,
    budget.run<{ caseId: string }>(async (request, response, signal) => {
      const form = nextRound.safeParse(request.body);
      if (!form.success) throw new HttpError(400, "Check the rejection date and round details.");
      const uploads = uploadedDocuments(request);
      const files = uploads.map(({ file }) => file.buffer);
      const extracted = await extractPdfs(files, signal);
      signal.throwIfAborted();
      const { caseId } = request.params;
      const actor = authenticatedUser(request).id;
      const { rejectionDate, approvedAmountPaise, requestId, expectedRound } = form.data;
      const digest = requestId && createHash("sha256").update(JSON.stringify([
        [rejectionDate, approvedAmountPaise, expectedRound],
        uploads.map(({ file, kind }) => [kind, file.originalname, createHash("sha256").update(file.buffer).digest("hex")]),
      ])).digest("hex");
      const result = persist.append(caseId, files, () => {
        ownedCase(db, caseId, actor);
        const existing = requestId && db.prepare<[string, string], { digest: string }>(`
          SELECT upload_digest AS digest FROM rejection_rounds WHERE case_id = ? AND upload_request_id = ?
        `).get(caseId, requestId);
        if (existing) {
          if (existing.digest !== digest) throw new HttpError(409, "This upload request was already used with different details.");
          return readCase(db, caseId, actor);
        }
        const prior = latestRound.get(caseId);
        const previousDay = prior && parseCalendarDate(prior.date);
        if (!prior || previousDay == null || parseCalendarDate(rejectionDate)! < previousDay) {
          throw new HttpError(409, "The next notice date must be on or after the previous notice date.");
        }
        if (expectedRound !== undefined && expectedRound !== prior.number) {
          throw new HttpError(409, "Another round was added. Reopen the case before adding a round.");
        }
      }, (paths) => {
        const prior = latestRound.get(caseId)!;
        return storeRound(caseId, actor, rejectionDate, prior.number + 1, uploads, extracted, paths, {
          approvedAmountPaise: approvedAmountPaise ?? prior.approvedAmountPaise ?? undefined, requestId, digest,
        });
      });
      response.status(201).json(result);
    }));

  return router;
}
