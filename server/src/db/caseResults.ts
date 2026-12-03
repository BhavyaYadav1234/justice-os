import type Database from "better-sqlite3";
import { caseReply, roundResult, type Objection, type RoundResult } from "../apiContracts.js";
import { validateChronology } from "../engines/chronologyValidator.js";
import { reconcileFinances } from "../engines/financialReconciler.js";
import { calculateAppealReadinessScore } from "../engines/readinessScorer.js";
import { replayRejectionRound } from "../engines/rejectionReplay.js";
import { HttpError } from "../security/httpError.js";


type CaseRow = {
  id: string; category: string; institution: string; desiredOutcome: string;
  claimAmountPaise: number; approvedAmountPaise: number | null; disputedAmountPaise: number | null;
  isSynthetic: number; requiresHumanReview: number;
};

type RoundRow = {
  id: number; roundNumber: number; rejectionDate: string; submittedAt: string | null;
  correctiveAction: string | null; result: string | null;
};

export function ownedCase(db: Database.Database, caseId: string, actor: string) {
  const row = db.prepare<[string, string], CaseRow>(`
    SELECT id, category, institution, desired_outcome AS desiredOutcome, claim_amount_paise AS claimAmountPaise,
      approved_amount_paise AS approvedAmountPaise, disputed_amount_paise AS disputedAmountPaise,
      is_synthetic AS isSynthetic, requires_human_review AS requiresHumanReview
    FROM cases WHERE id = ? AND user_id = ?
  `).get(caseId, actor);
  if (!row) throw new HttpError(404, "Resource not found.");
  return row;
}

export function readCase(db: Database.Database, caseId: string, actor: string) {
  const row = ownedCase(db, caseId, actor);
  const roundRows = db.prepare<[string], RoundRow>(`
    SELECT r.id, r.round_number AS roundNumber, r.rejection_date AS rejectionDate,
      r.corrective_evidence_submitted_at AS submittedAt, r.corrective_action AS correctiveAction, s.result_json AS result
    FROM rejection_rounds r LEFT JOIN round_results s ON s.case_id = r.case_id AND s.round_id = r.id
    WHERE r.case_id = ? ORDER BY r.round_number
  `).all(caseId);
  if (!roundRows.length) throw new HttpError(404, "Resource not found.");

  const pages = db.prepare<[string, string], { pageNumber: number; text: string }>(`
    SELECT page_number AS pageNumber, text FROM document_pages WHERE case_id = ? AND document_id = ?
    ORDER BY page_number
  `);
  const documents = db.prepare<[string], {
    id: string; filename: string; kind: string; roundNumber: number | null; storagePath: string | null;
  }>(`
    SELECT CAST(d.id AS TEXT) AS id, d.filename, d.kind, r.round_number AS roundNumber, d.storage_path AS storagePath
    FROM documents d LEFT JOIN rejection_rounds r ON r.case_id = d.case_id AND r.id = d.rejection_round_id
    WHERE d.case_id = ? ORDER BY d.id
  `).all(caseId).map(({ storagePath, ...document }) => ({
    ...document, pages: pages.all(caseId, document.id),
    pdfUrl: storagePath ? `/api/cases/${caseId}/documents/${document.id}/file` : undefined,
  }));
  const storedObjections = db.prepare<[string, number], Objection & { id: number }>(`
    SELECT id, objection_key AS objectionKey, category, description, addressed_at AS addressedAt,
      rule_verification AS ruleVerification
    FROM objections WHERE case_id = ? AND rejection_round_id = ? ORDER BY id
  `);
  const citations = db.prepare<[string, number], {
    role: string; documentId: string; pageNumber: number; extract: string;
  }>(`
    SELECT role, CAST(document_id AS TEXT) AS documentId, page_number AS pageNumber, extract
    FROM objection_citations WHERE case_id = ? AND objection_id = ?
  `);
  const storedEvidence = db.prepare<[string, number], {
    roundNumber: number; objectionKey: string; documentId: string; pageNumber: number; extract: string;
  }>(`
    SELECT r.round_number AS roundNumber, o.objection_key AS objectionKey,
      CAST(e.document_id AS TEXT) AS documentId, e.page_number AS pageNumber, e.extract
    FROM evidence_mappings e JOIN objections o ON o.case_id = e.case_id AND o.id = e.objection_id
    JOIN rejection_rounds r ON r.case_id = o.case_id AND r.id = o.rejection_round_id
    WHERE e.case_id = ? AND r.id = ? ORDER BY e.id
  `);
  const results = roundRows.map(({ result }) => result === null ? undefined : roundResult.parse(JSON.parse(result)));
  const rounds = roundRows.map(({ id, result: _result, ...round }, index) => ({
    ...round, analysisMode: results[index]?.analysisMode,
    objections: results[index]?.analysis?.objections ?? storedObjections.all(caseId, id).map(({ id, ...item }) => {
      const sources = new Map(citations.all(caseId, id).map(({ role, ...source }) => [role, source]));
      return { ...item, rule: sources.get("policy") ?? null, notice: sources.get("notice") };
    }),
  }));
  const latest = rounds.at(-1)!;
  const summary = results.at(-1);
  const evidenceMappings = roundRows.flatMap(({ id }, index) =>
    results[index]?.analysis?.evidenceMappings ?? storedEvidence.all(caseId, id));
  return caseReply.parse({
    ...row, isSynthetic: Boolean(row.isSynthetic), requiresHumanReview: Boolean(row.requiresHumanReview),
    displayId: row.isSynthetic ? "JOS-2026-001" : undefined,
    approvedAmountPaise: summary ? summary.financialComparison.approvedPaise : row.approvedAmountPaise,
    disputedAmountPaise: summary
      ? summary.financialComparison.reportedDisputedPaise ?? summary.financialComparison.expectedDisputedPaise ?? 0
      : row.disputedAmountPaise ?? 0,
    rounds, documents, evidenceMappings,
    replay: summary?.replay ?? replayRejectionRound(db, { ...latest, caseId }),
    ...summary && {
      analysisMode: summary.analysisMode, financialComparison: summary.financialComparison,
      chronology: summary.chronology, evaluationDate: summary.evaluationDate, readiness: summary.readiness,
    },
    analysisAvailable: Boolean(process.env.OPENAI_API_KEY) &&
      (summary?.analysisMode === "pending_review" || (!summary && !row.isSynthetic && latest.objections.length === 0)),
    analysisMessage: summary?.analysisMode === "pending_review"
      ? "Review the redacted excerpts before sending them for automated analysis."
      : summary?.analysis?.analysisMessage,
    appealDraft: summary?.analysis?.appealDraft,
  });
}

export function saveRoundResult(
  db: Database.Database, row: CaseRow,
  round: { id: number; number: number; rejectionDate: string },
  analysisMode: RoundResult["analysisMode"], evaluationDate: string,
  analysis?: RoundResult["analysis"],
) {
  const financialComparison = reconcileFinances({
    claimedPaise: row.claimAmountPaise,
    approvedPaise: row.approvedAmountPaise ?? undefined,
    disputedPaise: row.disputedAmountPaise ?? undefined,
  });
  const chronology = validateChronology({ rejection: round.rejectionDate }, { asOf: evaluationDate });
  const objections = analysis?.objections ?? [];
  const replay = replayRejectionRound(db, {
    caseId: row.id, roundNumber: round.number, rejectionDate: round.rejectionDate, objections,
  });
  const kinds = db.prepare<[string, number]>(`
    SELECT kind FROM documents WHERE case_id = ? AND (kind = 'application' OR rejection_round_id = ?)
  `).pluck().all(row.id, round.id);
  const readiness = calculateAppealReadinessScore({
    requiredDocuments: [kinds.includes("rejection_notice"), kinds.includes("application"), false],
    rejectionGroundsAddressed: objections.map(({ addressedAt }) => Boolean(addressedAt)),
    supportingEvidenceMapped: objections.map(() => false),
    rulesVerified: objections.map(() => false),
    procedureVerified: false, deadlineVerified: false,
  });
  const result = roundResult.parse({ analysisMode, evaluationDate, financialComparison, chronology, replay, readiness, analysis });
  db.prepare(`
    INSERT INTO round_results (case_id, round_id, result_json) VALUES (?, ?, ?)
    ON CONFLICT(case_id, round_id) DO UPDATE SET result_json = excluded.result_json
  `).run(row.id, round.id, JSON.stringify(result));
}
