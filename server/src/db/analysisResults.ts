import type Database from "better-sqlite3";
import type { PipelineDocument, runRejectionPipeline } from "../ai/rejectionPipeline.js";
import { VERIFICATION_REQUIRED, type Citation } from "../engines/groundingGuard.js";
import { createGroundingGuard } from "./citationGrounding.js";
import { recordCaseAction } from "./caseAudit.js";
import { HttpError } from "../security/httpError.js";

type Analysis = Omit<Awaited<ReturnType<typeof runRejectionPipeline>>, "financialComparison" | "requiresHumanReview">;
export type StoredDocument = PipelineDocument & { filename: string };

export function saveAnalysis(
  db: Database.Database,
  caseId: string,
  actor: string,
  round: { id: number; number: number },
  documents: readonly StoredDocument[],
  analysis: Analysis,
) {
  const guard = createGroundingGuard(db, caseId);
  const byId = new Map(documents.map((document) => [document.id, document]));
  const grounded = (source: Citation, allowedKinds: readonly string[]) => {
    const document = byId.get(source.documentId);
    return document !== undefined && guard(analysis.restoreCitation(source), document, allowedKinds) === "Grounded";
  };
  const valid = analysis.objections.every(({ notice }) => byId.get(notice.documentId)?.currentNotice === true && grounded(notice, ["rejection_notice"])) &&
    analysis.evidenceMappings.every(({ source }) => grounded(source, ["supporting"])) &&
    analysis.policyFindings.every(({ rule }) => !rule || grounded(rule, ["policy"])) &&
    analysis.contradictions.every(({ source }) => grounded(source, ["supporting", "rejection_notice"]));
  if (!valid) throw new HttpError(422, VERIFICATION_REQUIRED);

  const insertObjection = db.prepare(`
    INSERT INTO objections (case_id, rejection_round_id, objection_key, category, description, rule_verification)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertCitation = db.prepare(`
    INSERT INTO objection_citations (case_id, objection_id, role, document_id, page_number, extract)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertEvidence = db.prepare(`
    INSERT INTO evidence_mappings (case_id, objection_id, document_id, page_number, extract)
    VALUES (?, ?, ?, ?, ?)
  `);
  const ids = new Map<string, number>();
  const objections = analysis.objections.map((item) => {
    const rule = analysis.policyFindings.find((finding) => finding.objectionKey === item.objectionKey)?.rule ?? null;
    const { lastInsertRowid } = insertObjection.run(
      caseId, round.id, item.objectionKey, item.category, item.notice.extract, VERIFICATION_REQUIRED,
    );
    ids.set(item.objectionKey, Number(lastInsertRowid));
    const saveCitation = (role: "notice" | "policy", source: Citation) => {
      const local = analysis.restoreCitation(source);
      insertCitation.run(caseId, lastInsertRowid, role, local.documentId, local.pageNumber, local.extract);
    };
    saveCitation("notice", item.notice);
    if (rule) saveCitation("policy", rule);
    return {
      objectionKey: item.objectionKey, category: item.category, description: item.notice.extract,
      addressedAt: null, ruleVerification: VERIFICATION_REQUIRED as typeof VERIFICATION_REQUIRED, notice: item.notice, rule,
    };
  });
  const evidenceMappings = analysis.evidenceMappings.map(({ objectionKey, source }) => {
    const objectionId = ids.get(objectionKey);
    if (objectionId === undefined) throw new Error("Grounded evidence has no persisted objection");
    const local = analysis.restoreCitation(source);
    insertEvidence.run(caseId, objectionId, local.documentId, local.pageNumber, local.extract);
    return { roundNumber: round.number, objectionKey, objectionId, ...source };
  });
  recordCaseAction(db, caseId, actor, "analysis_completed");
  return {
    objections, evidenceMappings, appealDraft: analysis.appealDraft, contradictions: analysis.contradictions,
    analysisMessage: analysis.sourceVerification ??
      (objections.length ? "" : "No objection extracts were identified. Review the original notice."),
  };
}
