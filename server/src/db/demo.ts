import type Database from "better-sqlite3";

export function seedDemo(db: Database.Database): void {
  const caseId = "JOS-2026-001";

  db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO cases (
        id, category, institution, claim_amount_paise, disputed_amount_paise,
        desired_outcome, is_synthetic
      ) VALUES (?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT (id) DO NOTHING
    `).run(
      caseId, "Medical reimbursement", "Synthetic reimbursement office",
      35_000_000, 20_000_000, "Recover the disputed reimbursement",
    );
    if (result.changes === 0) return;

    const insertRound = db.prepare(`
      INSERT INTO rejection_rounds (case_id, round_number, rejection_date, corrective_action, corrective_evidence_submitted_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    const round1 = insertRound.run(caseId, 1, "2026-08-10",
      "Corrective invoice and submission acknowledgement provided", "2026-08-15").lastInsertRowid;
    const round2 = insertRound.run(caseId, 2, "2026-08-25",
      "Certified signature verification provided", "2026-08-30").lastInsertRowid;
    const round3 = insertRound.run(caseId, 3, "2026-09-12", null, null).lastInsertRowid;

    const insertObjection = db.prepare(`
      INSERT INTO objections (case_id, rejection_round_id, objection_key, category, description)
      VALUES (?, ?, ?, ?, ?)
    `);
    const initialInvoiceObjection = insertObjection.run(
      caseId, round1, "original-invoice", "Missing documentation", "Original invoice missing",
    ).lastInsertRowid;
    insertObjection.run(
      caseId, round2, "signature", "Documentation mismatch", "Signature mismatch",
    );
    const repeatedInvoiceObjection = insertObjection.run(
      caseId, round3, "original-invoice", "Missing documentation", "Original invoice missing",
    ).lastInsertRowid;
    insertObjection.run(
      caseId, round3, "essentiality-certificate", "Documentation mismatch",
      "Essentiality certificate incomplete",
    );
    insertObjection.run(
      caseId, round3, "inadmissible-expenses", "Financial discrepancy",
      "Certain expenses inadmissible",
    );

    db.prepare("UPDATE objections SET addressed_at = ? WHERE id = ?")
      .run("2026-08-15", initialInvoiceObjection);

    const insertDocument = db.prepare(`
      INSERT INTO documents (case_id, rejection_round_id, kind, filename) VALUES (?, ?, ?, ?)
    `);
    insertDocument.run(caseId, null, "application", "Original_reimbursement_application.pdf");
    const invoice = insertDocument.run(
      caseId, round1, "invoice", "Hospital_invoices.pdf",
    ).lastInsertRowid;
    insertDocument.run(caseId, null, "receipt", "Payment_receipts.pdf");
    insertDocument.run(caseId, round3, "rejection_notice", "Rejection_letter.pdf");
    insertDocument.run(caseId, round1, "correspondence", "Submission_acknowledgement.pdf");
    insertDocument.run(caseId, null, "policy", "Applicable_reimbursement_rules.pdf");

    const mapEvidence = db.prepare(`
      INSERT INTO evidence_mappings (case_id, objection_id, document_id, page_number, extract)
      VALUES (?, ?, ?, 1, ?)
    `);
    for (const objection of [initialInvoiceObjection, repeatedInvoiceObjection]) {
      mapEvidence.run(caseId, objection, invoice,
        "Synthetic sample extract: Original hospital invoice for ₹3,50,000.");
    }
  })();
}
