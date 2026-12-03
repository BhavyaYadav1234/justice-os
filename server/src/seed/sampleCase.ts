import type Database from "better-sqlite3";
import type { PipelineDocument } from "../ai/rejectionPipeline.js";
import { replayRejectionRound } from "../engines/rejectionReplay.js";

const claim = {
  id: "JOS-2026-001",
  isSynthetic: true,
  requiresHumanReview: true,
  claimant: "Synthetic claimant, 83-year-old retired employee",
  category: "Medical reimbursement",
  institution: "Synthetic reimbursement office",
  claimAmountPaise: 35_000_000,
  disputedAmountPaise: 20_000_000,
  desiredOutcome: "Recover the disputed reimbursement",
} as const;

const rounds = [
  {
    roundNumber: 1, rejectionDate: "2026-08-10", submittedAt: "2026-08-15",
    correctiveAction: "Corrective invoice and submission acknowledgement provided",
    objections: [
      { objectionKey: "original-invoice", category: "Missing documentation",
        description: "Original invoice missing", addressedAt: "2026-08-15" },
    ],
  },
  {
    roundNumber: 2, rejectionDate: "2026-08-25", submittedAt: "2026-08-30",
    correctiveAction: "Certified signature verification provided",
    objections: [
      { objectionKey: "signature", category: "Documentation mismatch",
        description: "Signature mismatch", addressedAt: "2026-08-30" },
    ],
  },
  {
    roundNumber: 3, rejectionDate: "2026-09-12", submittedAt: null, correctiveAction: null,
    objections: [
      { objectionKey: "original-invoice", category: "Missing documentation",
        description: "Original invoice missing", addressedAt: null },
      { objectionKey: "essentiality-certificate", category: "Documentation mismatch",
        description: "Essentiality certificate incomplete", addressedAt: null },
      { objectionKey: "inadmissible-expenses", category: "Financial discrepancy",
        description: "Certain expenses inadmissible", addressedAt: null },
    ],
  },
] as const;

const documents = [
  { filename: "Original_reimbursement_application.pdf", kind: "application", roundNumber: null,
    text: "Synthetic reimbursement application. Retired employee, age 83. Total claim: ₹3,50,000." },
  { filename: "Hospital_invoices.pdf", kind: "invoice", roundNumber: 1,
    text: "Synthetic sample extract: Original hospital invoice for ₹3,50,000." },
  { filename: "Payment_receipts.pdf", kind: "receipt", roundNumber: null,
    text: "Synthetic payment receipt. Total hospital payment received: ₹3,50,000." },
  { filename: "Rejection_letter_round_1.pdf", kind: "rejection_notice", roundNumber: 1,
    text: "10 August 2026. Original invoice missing." },
  { filename: "Rejection_letter_round_2.pdf", kind: "rejection_notice", roundNumber: 2,
    text: "25 August 2026. Signature mismatch." },
  { filename: "Rejection_letter.pdf", kind: "rejection_notice", roundNumber: 3,
    text: "12 September 2026. Approved ₹1,50,000; ₹2,00,000 remains disputed. Original invoice missing. Essentiality certificate incomplete. Certain expenses inadmissible. No expense items or rule cited." },
  { filename: "Submission_acknowledgement.pdf", kind: "correspondence", roundNumber: 1,
    text: "15 August 2026. Received the original hospital invoice for the reimbursement claim." },
  { filename: "Certified_signature_verification.pdf", kind: "correspondence", roundNumber: 2,
    text: "30 August 2026. Received certified verification of the claimant’s signature." },
  { filename: "Essentiality_certificate.pdf", kind: "certificate", roundNumber: 3,
    text: "Synthetic essentiality certificate. Treating physician’s signature field: blank." },
  { filename: "Applicable_reimbursement_rules.pdf", kind: "policy", roundNumber: null,
    text: "Synthetic policy excerpt. Submit an original invoice and an essentiality certificate signed by the treating physician. The supplied excerpt contains no expense exclusions." },
] as const;

const ruleExtracts = new Map([
  ["original-invoice", "Submit an original invoice"],
  ["essentiality-certificate", "an essentiality certificate signed by the treating physician"],
]);

const evidence = [
  [1, "original-invoice", "Hospital_invoices.pdf"],
  [2, "signature", "Certified_signature_verification.pdf"],
  [3, "original-invoice", "Hospital_invoices.pdf"],
  [3, "original-invoice", "Submission_acknowledgement.pdf"],
  [3, "essentiality-certificate", "Essentiality_certificate.pdf"],
] as const;

export function loadSampleCase(db: Database.Database, userId: string | null = null) {
  return db.transaction(() => {
    const caseId = userId ? `${claim.id}-${userId}` : claim.id;
    db.prepare(`
      INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, disputed_amount_paise, desired_outcome, is_synthetic)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT (id) DO NOTHING
    `).run(caseId, userId, claim.category, claim.institution, claim.claimAmountPaise,
      claim.disputedAmountPaise, claim.desiredOutcome);
    const sample = db.prepare("SELECT 1 FROM cases WHERE id = ? AND user_id IS ? AND is_synthetic = 1")
      .get(caseId, userId);
    if (!sample) throw new Error("The reserved sample case ID is already in use");

    const roundIds = new Map<number, number>();
    const objectionIds = new Map<string, number>();
    const documentIds = new Map<string, number>();
    for (const round of rounds) {
      const { id: roundId } = db.prepare<unknown[], { id: number }>(`
        INSERT INTO rejection_rounds
          (case_id, round_number, rejection_date, corrective_action, corrective_evidence_submitted_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (case_id, round_number) DO UPDATE SET
          corrective_evidence_submitted_at = COALESCE(rejection_rounds.corrective_evidence_submitted_at,
            excluded.corrective_evidence_submitted_at)
        RETURNING id
      `).get(caseId, round.roundNumber, round.rejectionDate, round.correctiveAction, round.submittedAt)!;
      roundIds.set(round.roundNumber, roundId);

      for (const objection of round.objections) {
        const { objectionKey, category, description, addressedAt } = objection;
        const ruleVerification = ruleExtracts.has(objectionKey) ? "Verified" : "Verification required";
        const existing = db.prepare<[string, number, string], { id: number }>(`
          SELECT id FROM objections WHERE case_id = ? AND rejection_round_id = ? AND objection_key = ?
          ORDER BY id LIMIT 1
        `).get(caseId, roundId, objectionKey);
        if (existing) {
          db.prepare(`
            UPDATE objections SET addressed_at = COALESCE(addressed_at, ?), rule_verification = ?
            WHERE id = ?
          `).run(addressedAt, ruleVerification, existing.id);
          objectionIds.set(`${round.roundNumber}:${objectionKey}`, existing.id);
        } else {
          const { lastInsertRowid } = db.prepare(`
            INSERT INTO objections
              (case_id, rejection_round_id, objection_key, category, description, addressed_at, rule_verification)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(caseId, roundId, objectionKey, category, description, addressedAt, ruleVerification);
          objectionIds.set(`${round.roundNumber}:${objectionKey}`, Number(lastInsertRowid));
        }
      }
    }

    const pipelineDocuments = documents.map((document) => {
      const roundId = document.roundNumber === null ? null : roundIds.get(document.roundNumber)!;
      const existing = db.prepare<[string, number | null, string], { id: number }>(`
        SELECT id FROM documents WHERE case_id = ? AND rejection_round_id IS ? AND filename = ?
        ORDER BY id LIMIT 1
      `).get(caseId, roundId, document.filename);
      const id = existing?.id ?? Number(db.prepare(`
        INSERT INTO documents (case_id, rejection_round_id, kind, filename) VALUES (?, ?, ?, ?)
      `).run(caseId, roundId, document.kind, document.filename).lastInsertRowid);
      documentIds.set(document.filename, id);
      const kind = document.kind === "rejection_notice" || document.kind === "policy"
        ? document.kind : "supporting";
      return {
        id: String(id), filename: document.filename, kind, roundNumber: document.roundNumber,
        currentNotice: kind === "rejection_notice" && document.roundNumber === 3,
        pages: [{ pageNumber: 1, text: document.text }],
      } satisfies PipelineDocument & { filename: string; roundNumber: number | null };
    });

    const evidenceMappings = evidence.map(([roundNumber, objectionKey, filename]) => {
      const objectionId = objectionIds.get(`${roundNumber}:${objectionKey}`)!;
      const documentId = documentIds.get(filename)!;
      const extract = documents.find((document) => document.filename === filename)!.text;
      db.prepare(`
        INSERT INTO evidence_mappings (case_id, objection_id, document_id, page_number, extract)
        SELECT ?, ?, ?, 1, ? WHERE NOT EXISTS (
          SELECT 1 FROM evidence_mappings
          WHERE case_id = ? AND objection_id = ? AND document_id = ? AND page_number = 1
        )
      `).run(caseId, objectionId, documentId, extract, caseId, objectionId, documentId);
      return { roundNumber, objectionKey, objectionId, documentId, pageNumber: 1, extract };
    });

    const insertPage = db.prepare(`
      INSERT INTO document_pages (case_id, document_id, page_number, text) VALUES (?, ?, 1, ?)
      ON CONFLICT(case_id, document_id, page_number) DO NOTHING
    `);
    for (const document of pipelineDocuments) insertPage.run(caseId, document.id, document.pages[0].text);
    const insertPolicy = db.prepare(`
      INSERT INTO objection_citations (case_id, objection_id, role, document_id, page_number, extract)
      VALUES (?, ?, 'policy', ?, 1, ?) ON CONFLICT(case_id, objection_id, role) DO NOTHING
    `);
    for (const [key, objectionId] of objectionIds) {
      const extract = ruleExtracts.get(key.slice(key.indexOf(":") + 1));
      if (extract) insertPolicy.run(caseId, objectionId, documentIds.get("Applicable_reimbursement_rules.pdf"), extract);
    }

    const currentRound = rounds[2];
    return {
      ...claim,
      id: caseId,
      displayId: claim.id,
      rounds: rounds.map((round) => ({
        ...round,
        objections: round.objections.map((objection) => {
          const extract = ruleExtracts.get(objection.objectionKey);
          return {
            ...objection,
            ruleVerification: extract ? "Verified" : "Verification required",
            rule: extract ? {
              documentId: String(documentIds.get("Applicable_reimbursement_rules.pdf")!),
              pageNumber: 1,
              extract,
            } : null,
          };
        }),
      })),
      documents: pipelineDocuments,
      evidenceMappings,
      replay: replayRejectionRound(db, { ...currentRound, caseId }),
    };
  }).immediate();
}
