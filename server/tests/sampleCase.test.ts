import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { initializeSchema } from "../src/db/schema.js";
import { loadSampleCase } from "../src/seed/sampleCase.js";

it("loads the complete offline sample and reuses persisted IDs on repeat loads", () => {
  const db = new Database(":memory:");
  try {
    initializeSchema(db);
    db.exec("INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test')");
    const sample = loadSampleCase(db, "owner");
    expect(loadSampleCase(db, "owner")).toEqual(sample);
    expect(sample).toMatchObject({
      id: "JOS-2026-001-owner", displayId: "JOS-2026-001", claimAmountPaise: 35_000_000, disputedAmountPaise: 20_000_000,
      isSynthetic: true, requiresHumanReview: true,
    });
    expect(sample.rounds.map((round) => round.roundNumber)).toEqual([1, 2, 3]);
    expect(sample.rounds[2].objections).toMatchObject([
      { description: "Original invoice missing" },
      { description: "Essentiality certificate incomplete" },
      { description: "Certain expenses inadmissible", ruleVerification: "Verification required", rule: null },
    ]);
    expect(sample.replay.map(({ flag }) => flag)).toEqual([
      "recurring_unresolved_objection", null, null,
    ]);
    expect(db.prepare("SELECT COUNT(*) FROM documents").pluck().get()).toBe(sample.documents.length);
    expect(db.prepare("SELECT COUNT(*) FROM evidence_mappings").pluck().get()).toBe(sample.evidenceMappings.length);
  } finally {
    db.close();
  }
});
