import type Database from "better-sqlite3";

interface ExtractedObjection {
  // Use the same stable ground key stored in objections.objection_key.
  objectionKey: string;
}

interface RoundReference {
  caseId: string;
  roundNumber: number;
  // ISO 8601 date or timestamp from the rejection notice.
  rejectionDate: string;
}

interface NewRejectionRound<T extends ExtractedObjection> extends RoundReference {
  objections: readonly T[];
}

interface PriorCorrection {
  objectionKey: string;
  roundNumber: number;
  objectionId: number;
  documentId: number;
  submittedAt: string;
}

export function replayRejectionRound<T extends ExtractedObjection>(
  db: Database.Database,
  round: NewRejectionRound<T>,
) {
  if (round.objections.length === 0) return [];

  // A corrective document must be attached to the submitting round and mapped
  // to a ground marked addressed in that round.
  const corrections = db.prepare<RoundReference, PriorCorrection>(`
    SELECT DISTINCT
      objection.objection_key AS objectionKey,
      prior.round_number AS roundNumber,
      objection.id AS objectionId,
      document.id AS documentId,
      prior.corrective_evidence_submitted_at AS submittedAt
    FROM rejection_rounds AS prior
    JOIN objections AS objection
      ON objection.case_id = prior.case_id AND objection.rejection_round_id = prior.id
    JOIN evidence_mappings AS evidence
      ON evidence.case_id = objection.case_id AND evidence.objection_id = objection.id
    JOIN documents AS document
      ON document.case_id = evidence.case_id AND document.id = evidence.document_id
      AND document.rejection_round_id = prior.id
    WHERE prior.case_id = @caseId
      AND prior.round_number < @roundNumber
      AND julianday(prior.corrective_evidence_submitted_at) < julianday(@rejectionDate)
      AND julianday(objection.addressed_at) < julianday(@rejectionDate)
    ORDER BY prior.round_number, objection.id, document.id
  `).all({ caseId: round.caseId, roundNumber: round.roundNumber, rejectionDate: round.rejectionDate });

  const correctionsByKey = new Map<string, PriorCorrection[]>();
  for (const correction of corrections) {
    const matches = correctionsByKey.get(correction.objectionKey) ?? [];
    matches.push(correction);
    correctionsByKey.set(correction.objectionKey, matches);
  }

  return round.objections.map((objection) => {
    const priorCorrections = correctionsByKey.get(objection.objectionKey) ?? [];
    return {
      objection,
      flag: priorCorrections.length > 0 ? "recurring_unresolved_objection" as const : null,
      priorCorrections,
    };
  });
}
