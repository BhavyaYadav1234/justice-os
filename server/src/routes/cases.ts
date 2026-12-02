import type Database from "better-sqlite3";
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import multer from "multer";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { runRejectionPipeline, PipelineDocument } from "../ai/rejectionPipeline.js";
import { loadSampleCase } from "../seed/sampleCase.js";

const upload = multer({
  limits: { files: 10, fileSize: 10 * 1024 * 1024, fields: 20, parts: 32 },
});
const kinds = z.array(z.enum(["rejection_notice", "policy", "supporting"]));
const claim = z.object({
  institution: z.string().trim().min(1).max(150),
  desiredOutcome: z.string().trim().min(1).max(500),
  claimAmountPaise: z.coerce.number().int().positive(),
  disputedAmountPaise: z.coerce.number().int().nonnegative(),
  rejectionDate: z.iso.date(),
  analyze: z.enum(["true", "false"]),
});

export function caseRoutes(db: Database.Database, uploadsDirectory: string, requireAuth: RequestHandler) {
  const router = Router();
  router.use(requireAuth);
  router.param("caseId", (request, response, next, caseId: string) => {
    const row = db.prepare<[string], { user_id: string | null }>(
      "SELECT user_id FROM cases WHERE id = ?",
    ).get(caseId);
    if (!row) {
      response.sendStatus(404);
      return;
    }
    if (row.user_id !== request.user!.id) {
      response.sendStatus(403);
      return;
    }
    next();
  });

  router.post("/load-sample", (request, response) => {
    response.json(loadSampleCase(db, request.user!.id));
  });

  router.get("/:caseId/documents/:documentId", (request, response) => {
    const document = db.prepare<[string, string], { filename: string; storage_path: string }>(`
      SELECT filename, storage_path FROM documents WHERE case_id = ? AND id = ? AND storage_path IS NOT NULL
    `).get(request.params.caseId, request.params.documentId);
    if (!document) {
      response.sendStatus(404);
      return;
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.download(document.storage_path, document.filename);
  });

  router.post("/", upload.array("documents", 10), async (request, response) => {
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
    const { PDFParse } = await import("pdf-parse");
    const documents: (PipelineDocument & { filename: string; roundNumber: number })[] = [];
    for (const [index, file] of files.entries()) {
      if (file.buffer.subarray(0, 5).toString() !== "%PDF-") {
        response.status(400).json({ error: `${file.originalname} is not a PDF.` });
        return;
      }
      const parser = new PDFParse({ data: new Uint8Array(file.buffer) });
      try {
        const result = await parser.getText();
        const kind = documentKinds.data[index];
        documents.push({
          id: String(index + 1), filename: file.originalname, kind, roundNumber: 1,
          currentNotice: kind === "rejection_notice",
          pages: result.pages.map((page) => ({ pageNumber: page.num, text: page.text })),
        });
      } catch {
        response.status(422).json({ error: `Could not read ${file.originalname}. Try an unlocked PDF.` });
        return;
      } finally {
        await parser.destroy();
      }
    }

    let analysis: Awaited<ReturnType<typeof runRejectionPipeline>> | undefined;
    let analysisMessage = "Documents saved. Objections and evidence still need review.";
    if (details.analyze === "true" && process.env.OPENAI_API_KEY) {
      try {
        const pipeline = await import("../ai/rejectionPipeline.js");
        analysis = await pipeline.runRejectionPipeline({
          documents,
          amounts: {
            claimedPaise: details.claimAmountPaise,
            approvedPaise: details.claimAmountPaise - details.disputedAmountPaise,
          },
        });
        analysisMessage = analysis.objections.length ? ""
          : "No objection extracts were identified. Review the original notice.";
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
        const roundId = db.prepare(`
          INSERT INTO rejection_rounds (case_id, round_number, rejection_date) VALUES (?, 1, ?)
        `).run(id, rejectionDate).lastInsertRowid;

        const savedDocuments = documents.map((document, index) => {
          const saved = db.prepare(`
            INSERT INTO documents (case_id, rejection_round_id, kind, filename, storage_path)
            VALUES (?, ?, ?, ?, ?)
          `).run(id, roundId, document.kind, document.filename, paths[index]);
          const savedId = String(saved.lastInsertRowid);
          return { ...document, id: savedId, pdfUrl: `/api/cases/${id}/documents/${savedId}` };
        });
        const remapCitation = (source: { documentId: string; pageNumber: number; extract: string }) => ({
          ...source, documentId: savedDocuments[Number(source.documentId) - 1].id,
        });
        const objectionIds = new Map<string, number>();
        const objections = analysis?.objections.map((item) => {
          const finding = analysis?.policyFindings.find((policy) => policy.objectionKey === item.objectionKey);
          const ruleVerification = finding?.status ?? "Verification required";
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

  router.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (!(error instanceof multer.MulterError)) {
      next(error);
      return;
    }
    response.status(400).json({ error: "Upload up to 10 PDFs, with a maximum of 10 MB per file." });
  });
  return router;
}
