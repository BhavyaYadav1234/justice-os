import type Database from "better-sqlite3";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { json, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { rateLimitStore } from "../db/rateLimitStore.js";
import { z } from "zod";
import { roundResult } from "../apiContracts.js";
import { ownedCase, readCase, saveRoundResult } from "../db/caseResults.js";
import { saveAnalysis, type StoredDocument } from "../db/analysisResults.js";
import { recordCaseAction } from "../db/caseAudit.js";
import { resolveCaseFile } from "../security/caseStorage.js";
import { extractPdfs } from "../security/pdfExtraction.js";
import { HttpError } from "../security/httpError.js";
import { type createWorkBudget } from "../security/workBudget.js";
import { authenticatedUser } from "./auth.js";

const confirmInput = z.strictObject({ approval: z.string().regex(/^\d{13}\.[a-f0-9]{64}\.[a-f0-9]{64}$/) });
const documentKind = z.enum(["rejection_notice", "supporting", "policy"]);

export function registerCaseAnalysis(
  router: Router, db: Database.Database, root: string, budget: ReturnType<typeof createWorkBudget>,
  secret: string | Buffer,
) {
  const active = new Set<string>();
  const analysisLimit = (scope: string, limit: number) => rateLimit({
    store: rateLimitStore(db, scope),
    windowMs: 15 * 60 * 1000, limit, keyGenerator: (request) => authenticatedUser(request).id,
    standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "Too many analysis requests. Try again later." },
  });
  const ownedRound = db.prepare<[string, string], { id: number; number: number; rejectionDate: string }>(`
    SELECT r.id, r.round_number AS number, r.rejection_date AS rejectionDate FROM rejection_rounds r
    JOIN cases c ON c.id = r.case_id
    WHERE c.id = ? AND c.user_id = ?
    ORDER BY r.round_number DESC LIMIT 1
  `);
  const stored = db.prepare<{ caseId: string; roundId: number }, {
    id: string; filename: string; kind: string; path: string; current: number;
  }>(`
    SELECT CAST(id AS TEXT) AS id, filename, kind, storage_path AS path, rejection_round_id = @roundId AS current
    FROM documents WHERE case_id = @caseId AND storage_path IS NOT NULL AND (
      rejection_round_id = @roundId OR (
        rejection_round_id IN (
          SELECT p.id FROM rejection_rounds p JOIN rejection_rounds r ON r.case_id = p.case_id
          WHERE p.case_id = @caseId AND r.id = @roundId AND p.round_number < r.round_number
        ) AND EXISTS (SELECT 1 FROM document_pages p WHERE p.case_id = documents.case_id AND p.document_id = documents.id)
      )
    ) ORDER BY current DESC, CASE WHEN kind = 'rejection_notice' THEN 0 ELSE 1 END, id DESC LIMIT 20
  `);
  const pages = db.prepare<[string, string], { pageNumber: number; text: string }>(`
    SELECT page_number AS pageNumber, text FROM document_pages WHERE case_id = ? AND document_id = ?
    ORDER BY page_number
  `);
  const roundSummary = db.prepare<[string, number], { result_json: string }>(
    "SELECT result_json FROM round_results WHERE case_id = ? AND round_id = ?",
  );
  const legacyCompleted = db.prepare<[string, number]>(`
    SELECT 1 FROM objections WHERE case_id = ? AND rejection_round_id = ? LIMIT 1
  `);

  function summary(caseId: string, roundId: number) {
    const row = roundSummary.get(caseId, roundId);
    return row && roundResult.parse(JSON.parse(row.result_json));
  }

  function completed(caseId: string, roundId: number) {
    const result = summary(caseId, roundId);
    return result ? result.analysisMode !== "pending_review" : Boolean(legacyCompleted.get(caseId, roundId));
  }

  async function load(caseId: string, actor: string, signal: AbortSignal) {
    if (!process.env.OPENAI_API_KEY) throw new HttpError(503, "Automated analysis is unavailable.");
    const round = ownedRound.get(caseId, actor);
    if (!round) throw new HttpError(404, "Resource not found.");
    if (completed(caseId, round.id)) throw new HttpError(409, "This rejection round has already been analyzed.");
    const rows = stored.all({ caseId, roundId: round.id });
    const revision = createHash("sha256").update(JSON.stringify([round, rows]));
    const documents: StoredDocument[] = [];
    let remaining = 25 * 1024 * 1024;
    const legacy: { document: StoredDocument; bytes: Buffer }[] = [];
    for (const row of rows) {
      const kind = documentKind.parse(row.kind);
      const storedPages = pages.all(caseId, row.id);
      const document: StoredDocument = {
        id: row.id, filename: row.filename, kind, currentNotice: kind === "rejection_notice" && Boolean(row.current),
        pages: storedPages,
      };
      documents.push(document);
      if (storedPages.length) continue;

      // Older cases stored only the PDF original.
      const path = resolveCaseFile(root, caseId, row.path);
      if (!path) throw new HttpError(409, "A case document is unavailable.");
      const size = statSync(path).size;
      if (size > remaining || size > 10 * 1024 * 1024) throw new HttpError(413, "Stored PDFs exceed the analysis limit.");
      const bytes = await readFile(path, { signal });
      if (bytes.length !== size) throw new HttpError(409, "A case document changed. Open a new preview.");
      remaining -= bytes.length;
      revision.update(createHash("sha256").update(bytes).digest());
      legacy.push({ document, bytes });
    }
    if (legacy.length) {
      const extracted = await extractPdfs(legacy.map(({ bytes }) => bytes), signal);
      legacy.forEach(({ document }, index) => { document.pages = extracted[index].pages; });
    }
    return { documents, round, revision: revision.digest("hex"), rows };
  }

  function fingerprint(revision: string, pages: unknown) {
    return createHash("sha256").update(JSON.stringify([revision, pages])).digest("hex");
  }

  function signature(caseId: string, actor: string, expires: string, digest: string) {
    return createHmac("sha256", secret).update("case-analysis-preview-v1:")
      .update(JSON.stringify([caseId, actor, expires, digest])).digest();
  }

  router.post("/:caseId/analysis-preview", analysisLimit("analysis-preview", 10), budget.acquire, budget.run<{ caseId: string }>(async (request, response, signal) => {
    const { caseId } = request.params;
    if (typeof caseId !== "string") throw new HttpError(404, "Resource not found.");
    const actor = authenticatedUser(request).id;
    const { documents, revision } = await load(caseId, actor, signal);
    const pipeline = await import("../ai/rejectionPipeline.js");
    const preview = pipeline.prepareAnalysisDocuments(documents).documents;
    if (!preview.some((document) => document.currentNotice && document.pages.length)) {
      throw new HttpError(422, "No rejection notice text fits the analysis limits.");
    }
    const expires = String(Date.now() + 5 * 60 * 1000);
    const digest = fingerprint(revision, preview);
    const approval = `${expires}.${digest}.${signature(caseId, actor, expires, digest).toString("hex")}`;
    response.json({ approval, documents: preview });
  }));

  router.post(["/:caseId/analyze", "/:caseId/analysis"], analysisLimit("analysis", 5), budget.acquire, json({ limit: "1kb" }), budget.run<{ caseId: string }>(async (request, response, signal) => {
    if (!request.is("application/json")) throw new HttpError(415, "Send a JSON request.");
    const { caseId } = request.params;
    if (typeof caseId !== "string") throw new HttpError(404, "Resource not found.");
    const actor = authenticatedUser(request).id;
    const input = confirmInput.safeParse(request.body);
    if (!input.success) throw new HttpError(400, "An approved redacted preview is required.");
    const [expires, digest, proof] = input.data.approval.split(".");
    if (!expires || !digest || !proof || Number(expires) <= Date.now() ||
        !timingSafeEqual(signature(caseId, actor, expires, digest), Buffer.from(proof, "hex"))) {
      throw new HttpError(409, "Open a new redacted preview.");
    }
    if (active.has(caseId)) throw new HttpError(409, "Case analysis is already in progress.");
    active.add(caseId);
    try {
      const { documents, round, revision, rows } = await load(caseId, actor, signal);
      function ensureCurrentRevision() {
        if (ownedRound.get(caseId, actor)?.id !== round.id ||
            JSON.stringify(stored.all({ caseId, roundId: round.id })) !== JSON.stringify(rows) || completed(caseId, round.id)) {
          throw new HttpError(409, "The case changed during analysis.");
        }
      }
      const pipeline = await import("../ai/rejectionPipeline.js");
      const preview = pipeline.prepareAnalysisDocuments(documents).documents;
      if (Number(expires) <= Date.now() || fingerprint(revision, preview) !== digest) {
        throw new HttpError(409, "The preview changed. Open a new redacted preview.");
      }
      signal.throwIfAborted();
      ensureCurrentRevision();
      let analysis;
      try {
        analysis = await pipeline.runRejectionPipeline({ documents }, {
          signal, referenceLabels: new Map(documents.map((doc) => [doc.id, doc.filename])),
        });
      } catch {
        if (signal.aborted) return;
        recordCaseAction(db, caseId, actor, "analysis_failed");
        throw new HttpError(502, "Automated analysis could not complete. Your documents remain available.");
      }
      signal.throwIfAborted();
      const result = db.transaction(() => {
        ensureCurrentRevision();
        const result = saveAnalysis(db, caseId, actor, round, documents, analysis);
        const row = ownedCase(db, caseId, actor);
        const previous = summary(caseId, round.id);
        if (previous) {
          row.approvedAmountPaise = previous.financialComparison.approvedPaise;
          row.disputedAmountPaise = previous.financialComparison.reportedDisputedPaise;
        }
        const evaluationDate = previous?.evaluationDate ?? new Date().toISOString().slice(0, 10);
        const insertPage = db.prepare(`
          INSERT INTO document_pages (case_id, document_id, page_number, text) VALUES (?, ?, ?, ?)
          ON CONFLICT(case_id, document_id, page_number) DO NOTHING
        `);
        for (const document of documents) {
          for (const page of document.pages) insertPage.run(caseId, document.id, page.pageNumber, page.text);
        }
        saveRoundResult(db, row, round, "structured_outputs", evaluationDate, result);
        return { ...result, case: readCase(db, caseId, actor) };
      }).immediate();
      response.json(result);
    } finally {
      active.delete(caseId);
    }
  }));
}
