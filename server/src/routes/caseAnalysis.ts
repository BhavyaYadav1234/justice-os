import type Database from "better-sqlite3";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { json, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { rateLimitStore } from "../db/rateLimitStore.js";
import { z } from "zod";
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
  const ownedRound = db.prepare<[string, string], { id: number; number: number }>(`
    SELECT r.id, r.round_number AS number FROM rejection_rounds r
    JOIN cases c ON c.id = r.case_id
    WHERE c.id = ? AND c.user_id = ? AND c.is_synthetic = 0
    ORDER BY r.round_number DESC LIMIT 1
  `);
  const stored = db.prepare<[string, number], {
    id: string; filename: string; kind: string; path: string;
  }>(`
    SELECT CAST(id AS TEXT) AS id, filename, kind, storage_path AS path FROM documents
    WHERE case_id = ? AND rejection_round_id = ? AND storage_path IS NOT NULL ORDER BY id
  `);
  const completed = db.prepare("SELECT 1 FROM audit_logs WHERE case_id = ? AND action = 'analysis_completed' LIMIT 1");

  async function load(caseId: string, actor: string, signal: AbortSignal) {
    if (!process.env.OPENAI_API_KEY) throw new HttpError(503, "Automated analysis is unavailable.");
    const round = ownedRound.get(caseId, actor);
    if (!round) throw new HttpError(404, "Resource not found.");
    if (completed.get(caseId)) throw new HttpError(409, "This case has already been analyzed.");
    const rows = stored.all(caseId, round.id);
    const revision = createHash("sha256").update(JSON.stringify(rows));
    const files: Buffer[] = [];
    let remaining = 25 * 1024 * 1024;
    for (const row of rows) {
      const path = resolveCaseFile(root, caseId, row.path);
      if (!path) throw new HttpError(409, "A case document is unavailable.");
      const size = statSync(path).size;
      if (size > remaining || size > 10 * 1024 * 1024) throw new HttpError(413, "Stored PDFs exceed the analysis limit.");
      const bytes = await readFile(path, { signal });
      if (bytes.length !== size) throw new HttpError(409, "A case document changed. Open a new preview.");
      remaining -= bytes.length;
      revision.update(createHash("sha256").update(bytes).digest());
      files.push(bytes);
    }
    const extracted = await extractPdfs(files, signal);
    const documents: StoredDocument[] = rows.map((row, index) => {
      const parsed = extracted[index];
      if (!parsed) throw new Error("Missing extracted document");
      const kind = documentKind.parse(row.kind);
      return { id: row.id, filename: row.filename, kind, currentNotice: kind === "rejection_notice", pages: parsed.pages };
    });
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

  router.post("/:caseId/analysis", analysisLimit("analysis", 5), budget.acquire, json({ limit: "1kb" }), budget.run<{ caseId: string }>(async (request, response, signal) => {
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
            JSON.stringify(stored.all(caseId, round.id)) !== JSON.stringify(rows) || completed.get(caseId)) {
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
        return saveAnalysis(db, caseId, actor, round, documents, analysis);
      }).immediate();
      response.json(result);
    } finally {
      active.delete(caseId);
    }
  }));
}
