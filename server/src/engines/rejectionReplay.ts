import type Database from "better-sqlite3";
import { parseCalendarDate } from "./chronologyValidator.js";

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

function replayDay(date: string) {
  const calendarDay = parseCalendarDate(date);
  if (calendarDay !== null) return calendarDay;
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(date) ||
      parseCalendarDate(date.slice(0, 10)) === null) return null;
  const time = Date.parse(date);
  return Number.isFinite(time) ? parseCalendarDate(new Date(time).toISOString().slice(0, 10)) : null;
}

export function replayRejectionRound<T extends ExtractedObjection>(
  db: Database.Database,
  round: NewRejectionRound<T>,
) {
  if (round.objections.length === 0) return [];

  const rejectionDay = replayDay(round.rejectionDate);
  const isEarlier = (date: string | null) => {
    const day = date === null ? null : replayDay(date);
    return day !== null && rejectionDay !== null && day < rejectionDay;
  };
  const priorRounds = new Map<string, number[]>();
  const appearances = db.prepare<[string, number], { objectionKey: string; number: number; date: string }>(`
    SELECT DISTINCT o.objection_key AS objectionKey, r.round_number AS number, r.rejection_date AS date
    FROM objections o JOIN rejection_rounds r ON r.case_id = o.case_id AND r.id = o.rejection_round_id
    WHERE r.case_id = ? AND r.round_number < ? ORDER BY r.round_number
  `).all(round.caseId, round.roundNumber);
  for (const row of appearances) {
    const priorDay = replayDay(row.date);
    if (priorDay === null || rejectionDay === null || priorDay > rejectionDay) continue;
    const numbers = priorRounds.get(row.objectionKey) ?? [];
    numbers.push(row.number);
    priorRounds.set(row.objectionKey, numbers);
  }

  // A corrective document must be attached to the submitting round and mapped
  // to a ground marked addressed in that round.
  const corrections = db.prepare<Pick<RoundReference, "caseId" | "roundNumber">, PriorCorrection & { addressedAt: string | null }>(`
    SELECT DISTINCT
      objection.objection_key AS objectionKey,
      prior.round_number AS roundNumber,
      objection.id AS objectionId,
      document.id AS documentId,
      prior.corrective_evidence_submitted_at AS submittedAt,
      objection.addressed_at AS addressedAt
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
      AND prior.corrective_evidence_submitted_at IS NOT NULL
    ORDER BY prior.round_number, objection.id, document.id
  `).all({ caseId: round.caseId, roundNumber: round.roundNumber });

  const correctionsByKey = new Map<string, PriorCorrection[]>();
  for (const { addressedAt, ...correction } of corrections) {
    if (!isEarlier(addressedAt) || !isEarlier(correction.submittedAt)) continue;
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
      priorRounds: priorRounds.get(objection.objectionKey) ?? [],
    };
  });
}
