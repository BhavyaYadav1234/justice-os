import type Database from "better-sqlite3";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { runRejectionPipeline, PipelineDocument } from "../ai/rejectionPipeline.js";
import { loadSampleCase } from "../seed/sampleCase.js";
import { pdfUpload } from "../security/pdfUpload.js";
import { parseCalendarDate, validateChronology } from "../engines/chronologyValidator.js";
import { VERIFICATION_REQUIRED, type Citation } from "../engines/groundingGuard.js";
import { createGroundingGuard } from "../db/citationGrounding.js";
import { reconcileFinances } from "../engines/financialReconciler.js";
import { recordCaseAction } from "../db/caseAudit.js";
import { createCaseDeletion } from "../db/caseDeletion.js";

const indiaDate = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
});

const kinds = z.array(z.enum(["rejection_notice", "policy", "supporting"]));
const claim = z.object({
  institution: z.string().trim().min(1).max(150),
  desiredOutcome: z.string().trim().min(1).max(500),
  claimAmountPaise: z.coerce.number().int().positive(),
  disputedAmountPaise: z.coerce.number().int().nonnegative(),
  rejectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => parseCalendarDate(date) !== null),
  analyze: z.enum(["true", "false"]),
});

export function caseRoutes(db: Database.Database, uploadsDirectory: string) {
  const router = Router();
  const deleteCase = createCaseDeletion(db, uploadsDirectory);
  const limitUploads = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (request) => request.user!.id,
    message: { error: "Too many upload requests. Try again later." },
  });
  const limitAnalysis = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (request) => request.user!.id,
    skip: (request) => request.body?.analyze !== "true" || !process.env.OPENAI_API_KEY,
    message: { error: "Too many analysis requests. Try again later." },
  });
  router.param("caseId", (request, response, next, caseId: string) => {
    const row = db.prepare<[string], { user_id: string | null }>(
      "SELECT user_id FROM cases WHERE id = ?",
    ).get(caseId);
    if (!row || row.user_id !== request.user!.id) {
      response.sendStatus(404);
      return;
    }
    next();
  });

  router.post("/load-sample", (request, response) => {
    const sample = db.transaction(() => {
      const result = loadSampleCase(db, request.user!.id);
      recordCaseAction(db, result.id, "demo_loaded");
      return result;
    }).immediate();
    response.json(sample);
  });

  router.get("/:caseId/audit-log", (request, response) => {
    const entries = db.prepare(`
      SELECT id, action, created_at AS timestamp FROM audit_logs WHERE case_id = ? ORDER BY id DESC
    `).all(request.params.caseId);
    response.json({ entries });
  });

  router.delete("/:caseId", (request, response) => {
    const result = deleteCase(request.params.caseId, request.user!.id);
    if (result === "missing") response.sendStatus(404);
    else if (result === "pending") response.status(202).json({ cleanupPending: true });
    else response.sendStatus(204);
  });

  router.get("/:caseId/documents/:documentId", (request, response, next) => {
    const document = db.prepare<[string, string], { filename: string; storage_path: string }>(`
      SELECT filename, storage_path FROM documents WHERE case_id = ? AND id = ? AND storage_path IS NOT NULL
    `).get(request.params.caseId, request.params.documentId);
    if (!document) {
      response.sendStatus(404);
      return;
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    const caseId = request.params.caseId;
    response.download(document.storage_path, document.filename, (error) => {
      if (error) {
        next(error);
        return;
      }
      try {
        db.prepare(`
          INSERT INTO audit_logs (case_id, action)
          SELECT id, 'document_downloaded' FROM cases WHERE id = ?
        `).run(caseId);
      } catch (auditError) {
        console.error("Could not record case document download", auditError);
      }
    });
  });

  router.post("/", limitUploads, pdfUpload, limitAnalysis, async (request, response) => {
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

    const details = form.data;
    const amounts = { claimedPaise: details.claimAmountPaise, disputedPaise: details.disputedAmountPaise };
    const financialComparison = reconcileFinances(amounts);
    const dateParts = indiaDate.formatToParts(new Date());
    const asOf = ["year", "month", "day"].map((part) => dateParts.find(({ type }) => type === part)!.value).join("-");
    const chronology = validateChronology({ rejection: details.rejectionDate }, { asOf });
    const { PDFParse } = await import("pdf-parse");
    const documents: (PipelineDocument & { filename: string; roundNumber: number; pageCount: number })[] = [];
    for (const [index, file] of files.entries()) {
      try {
        const parser = new PDFParse({ data: new Uint8Array(file.buffer) });
        try {
          const result = await parser.getText();
          const kind = documentKinds.data[index];
          documents.push({
            id: String(index + 1), filename: file.originalname, kind, roundNumber: 1, pageCount: result.total,
            currentNotice: kind === "rejection_notice",
            pages: result.pages.map((page) => ({ pageNumber: page.num, text: page.text })),
          });
        } finally {
          await parser.destroy();
        }
      } catch {
        response.status(400).json({ error: `Could not read ${file.originalname}. Try an unlocked PDF.` });
        return;
      }
    }

    let analysis: Awaited<ReturnType<typeof runRejectionPipeline>> | undefined;
    let analysisMessage = "Documents saved. Objections and evidence still need review.";
    if (details.analyze === "true" && process.env.OPENAI_API_KEY) {
      try {
        const pipeline = await import("../ai/rejectionPipeline.js");
        analysis = await pipeline.runRejectionPipeline({
          documents,
          amounts,
        });
        analysisMessage = analysis.sourceVerification ??
          (analysis.objections.length ? "" : "No objection extracts were identified. Review the original notice.");
      } catch {
        analysisMessage = "Automated analysis could not complete. Your documents are available for review.";
      }
    } else if (details.analyze === "true") {
      analysisMessage = "Automated analysis is unavailable without an API key. Your documents are available for review.";
    }

    const id = `JOS-${randomUUID()}`;
    const directory = resolve(uploadsDirectory, id);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const paths = files.map((_, index) => join(directory, `${index + 1}.pdf`));
    try {
      for (const [index, file] of files.entries()) {
        await writeFile(paths[index], file.buffer, { mode: 0o600 });
      }
      const result = db.transaction(() => {
        const { institution, desiredOutcome, claimAmountPaise, disputedAmountPaise, rejectionDate } = details;
        db.prepare(`
          INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, disputed_amount_paise, desired_outcome)
          VALUES (?, ?, 'Medical reimbursement', ?, ?, ?, ?)
        `).run(id, request.user!.id, institution, claimAmountPaise, disputedAmountPaise, desiredOutcome);
        recordCaseAction(db, id, "case_created");
        const roundId = db.prepare(`
          INSERT INTO rejection_rounds (case_id, round_number, rejection_date) VALUES (?, 1, ?)
        `).run(id, rejectionDate).lastInsertRowid;

        const savedDocuments = documents.map((document, index) => {
          const saved = db.prepare(`
            INSERT INTO documents (case_id, rejection_round_id, kind, filename, storage_path, page_count)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(id, roundId, document.kind, document.filename, paths[index], document.pageCount);
          const savedId = String(saved.lastInsertRowid);
          recordCaseAction(db, id, "document_uploaded");
          return { ...document, id: savedId, pdfUrl: `/api/cases/${id}/documents/${savedId}` };
        });
        const uploads = new Map(documents.map((document, index) => [document.id, savedDocuments[index]]));
        const remapCitation = (source: Citation) => ({
          ...source, documentId: uploads.get(source.documentId)!.id,
        });
        if (analysis) {
          const result = analysis;
          const guard = createGroundingGuard(db, id);
          const grounded = (source: Citation, allowedKinds: readonly string[]) => {
            const document = uploads.get(source.documentId);
            return document !== undefined && guard(remapCitation(result.restoreCitation(source)), document, allowedKinds) === "Grounded";
          };
          if (!result.objections.every(({ notice }) => grounded(notice, ["rejection_notice"])) ||
              !result.evidenceMappings.every(({ source }) => grounded(source, ["supporting"])) ||
              !result.policyFindings.every(({ rule }) => !rule || grounded(rule, ["policy"])) ||
              !result.contradictions.every(({ source }) => grounded(source, ["supporting", "rejection_notice"]))) {
            analysis = undefined;
            analysisMessage = VERIFICATION_REQUIRED;
          }
        }
        if (details.analyze === "true") {
          recordCaseAction(db, id, analysis ? "analysis_completed"
            : process.env.OPENAI_API_KEY ? "analysis_failed" : "analysis_unavailable");
        }
        const objectionIds = new Map<string, number>();
        const objections = analysis?.objections.map((item) => {
          const finding = analysis?.policyFindings.find((policy) => policy.objectionKey === item.objectionKey);
          const ruleVerification = finding?.status ?? VERIFICATION_REQUIRED;
          const saved = db.prepare(`
            INSERT INTO objections (case_id, rejection_round_id, objection_key, category, description, rule_verification)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(id, roundId, item.objectionKey, item.category, item.notice.extract, ruleVerification);
          objectionIds.set(item.objectionKey, Number(saved.lastInsertRowid));
          return {
            objectionKey: item.objectionKey, category: item.category, description: item.notice.extract,
            addressedAt: null, ruleVerification, rule: finding?.rule ? remapCitation(finding.rule) : null,
          };
        }) ?? [];
        const evidenceMappings = analysis?.evidenceMappings.map(({ objectionKey, source }) => {
          const { documentId, pageNumber, extract } = remapCitation(source);
          const objectionId = objectionIds.get(objectionKey)!;
          db.prepare(`
            INSERT INTO evidence_mappings (case_id, objection_id, document_id, page_number, extract)
            VALUES (?, ?, ?, ?, ?)
          `).run(id, objectionId, documentId, pageNumber, extract);
          return { roundNumber: 1, objectionKey, objectionId, documentId, pageNumber, extract };
        }) ?? [];

        return {
          id, institution, desiredOutcome, claimAmountPaise, disputedAmountPaise,
          category: "Medical reimbursement", isSynthetic: false, requiresHumanReview: true,
          rounds: [{ roundNumber: 1, rejectionDate, submittedAt: null, correctiveAction: null, objections }],
          documents: savedDocuments, evidenceMappings, replay: [], analysisMessage,
          financialComparison, chronology,
          appealDraft: analysis?.appealDraft.replace(/\((\d+), p\. (\d+)\)/g,
            (reference, documentId: string, pageNumber: string) => {
              const document = savedDocuments[Number(documentId) - 1];
              return document ? `(${document.filename}, p. ${pageNumber})` : reference;
            }),
        };
      })();
      response.status(201).json(result);
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  });

  return router;
}
