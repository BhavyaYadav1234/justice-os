import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedDemo } from "../src/db/demo.js";
import { initializeSchema } from "../src/db/schema.js";
import { replayRejectionRound } from "../src/engines/rejectionReplay.js";

const round = {
  caseId: "JOS-2026-001-owner",
  roundNumber: 3,
  rejectionDate: "2026-09-12",
  objections: [
    { objectionKey: "original-invoice", description: "Hospital bill original was absent" },
    { objectionKey: "essentiality-certificate", description: "Certificate incomplete" },
  ],
};

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  initializeSchema(db);
  db.exec("INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test')");
  seedDemo(db, "owner");
});

afterEach(() => db.close());

describe("replayRejectionRound", () => {
  it("matches by ground key across nonadjacent rounds and reports the prior corrective document", () => {
    const result = replayRejectionRound(db, round);
    expect(result).toEqual([
      {
        objection: round.objections[0],
        flag: "recurring_unresolved_objection",
        priorRounds: [1],
        priorCorrections: [{
          objectionKey: "original-invoice",
          objectionId: expect.any(Number),
          documentId: expect.any(Number),
          roundNumber: 1,
          submittedAt: "2026-08-15",
        }],
      },
      { objection: round.objections[1], flag: null, priorCorrections: [], priorRounds: [] },
    ]);
    expect(db.prepare("SELECT filename FROM documents WHERE id = ?")
      .pluck().get(result[0].priorCorrections[0].documentId)).toBe("Hospital_invoices.pdf");
  });

  it("does not cross cases, count the current round, or require objections to be persisted", () => {
    expect(replayRejectionRound(db, { ...round, caseId: "another-case" })[0].flag).toBeNull();
    expect(replayRejectionRound(db, { ...round, roundNumber: 1 })[0].flag).toBeNull();
    expect(replayRejectionRound(db, { ...round, objections: [] })).toEqual([]);
    expect(replayRejectionRound(db, { ...round, roundNumber: 4 })[0].flag)
      .toBe("recurring_unresolved_objection");
    expect(db.prepare("SELECT COUNT(*) FROM rejection_rounds").pluck().get()).toBe(3);
  });

  it.each([
    ["submission confirmation", "UPDATE rejection_rounds SET corrective_evidence_submitted_at = NULL"],
    ["ground marked addressed", "UPDATE objections SET addressed_at = NULL"],
    ["document mapping", "DELETE FROM evidence_mappings"],
    ["document assigned to the submitting round", "UPDATE documents SET rejection_round_id = NULL"],
  ])("requires %s", (_condition, mutation) => {
    db.exec(mutation);
    expect(replayRejectionRound(db, round)[0].flag).toBeNull();
  });

  it.each(["2026-09-12", "2026-09-13", "invalid date"])(
    "ignores corrections submitted at or after the new notice, or with invalid dates (%s)",
    (submittedAt) => {
      db.prepare("UPDATE rejection_rounds SET corrective_evidence_submitted_at = ? WHERE round_number = 1")
        .run(submittedAt);
      expect(replayRejectionRound(db, round)[0].flag).toBeNull();
    },
  );

  it("does not match different ground keys with the same wording", () => {
    const objection = { objectionKey: "unrelated-ground", description: "Original invoice missing" };
    expect(replayRejectionRound(db, { ...round, objections: [objection] }))
      .toEqual([{ objection, flag: null, priorCorrections: [], priorRounds: [] }]);
  });

  it("does not flag a ground marked addressed after the new rejection", () => {
    db.exec("UPDATE objections SET addressed_at = '2026-09-13' WHERE addressed_at IS NOT NULL");
    expect(replayRejectionRound(db, round)[0].flag).toBeNull();
  });

  it("deduplicates multiple mapped pages in the same corrective document", () => {
    db.exec(`
      INSERT INTO evidence_mappings (case_id, objection_id, document_id, page_number, extract)
      SELECT case_id, objection_id, document_id, 2, 'Another page'
      FROM evidence_mappings WHERE page_number = 1
    `);
    expect(replayRejectionRound(db, round)[0].priorCorrections).toHaveLength(1);
  });
});
