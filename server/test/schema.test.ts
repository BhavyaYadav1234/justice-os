import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import { seedDemo } from "../src/db/demo.js";
import { initializeSchema, quarantineUserId } from "../src/db/schema.js";

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  initializeSchema(db);
});

afterEach(() => db.close());

it("migrates existing cases and audit events without guessing owners or actors", () => {
  db.exec(`
    DROP INDEX owned_cases_by_creation;
    ALTER TABLE cases DROP COLUMN user_id;
    ALTER TABLE audit_logs DROP COLUMN actor_user_id;
    INSERT INTO cases (id, category, institution, claim_amount_paise, desired_outcome)
    VALUES ('legacy', 'Medical', 'Legacy office', 0, 'Reimburse');
    INSERT INTO documents (case_id, kind, filename) VALUES ('legacy', 'invoice', 'legacy.pdf');
    INSERT INTO audit_logs (case_id, action) VALUES ('legacy', 'case_created');
  `);

  initializeSchema(db);
  initializeSchema(db);
  expect(db.prepare("SELECT user_id FROM cases WHERE id = 'legacy'").get()).toEqual({ user_id: quarantineUserId });
  expect(db.prepare("SELECT filename FROM documents WHERE case_id = 'legacy'").pluck().get()).toBe("legacy.pdf");
  expect(db.prepare("SELECT action, actor_user_id FROM audit_logs WHERE case_id = 'legacy'").get())
    .toEqual({ action: "case_created", actor_user_id: null });
  expect(() => db.exec("UPDATE audit_logs SET actor_user_id = 'unknown' WHERE case_id = 'legacy'"))
    .toThrow(/FOREIGN KEY constraint failed/);
  expect(db.prepare(`SELECT "notnull" FROM pragma_table_info('cases') WHERE name = 'user_id'`).pluck().get()).toBe(1);
  expect(db.prepare("SELECT name FROM pragma_index_info('owned_cases_by_creation') WHERE seqno = 0").pluck().get())
    .toBe("user_id");
  expect(() => db.exec("UPDATE cases SET user_id = NULL WHERE id = 'legacy'"))
    .toThrow(/NOT NULL constraint failed/);
  expect(db.pragma("foreign_key_check")).toEqual([]);
  expect(() => db.exec("UPDATE cases SET user_id = 'unknown' WHERE id = 'legacy'"))
    .toThrow(/FOREIGN KEY constraint failed/);
});

it("preserves existing owners and their linked records when enforcing NOT NULL", () => {
  const ddl = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'cases'").pluck().get() as string;
  db.pragma("foreign_keys = OFF");
  db.exec("DROP TABLE cases");
  db.exec(ddl.replace("user_id TEXT NOT NULL", "user_id TEXT"));
  db.pragma("foreign_keys = ON");
  db.exec(`
    INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test');
    INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, desired_outcome)
    VALUES ('owned-legacy', 'owner', 'Medical', 'Office', 100, 'Review');
    INSERT INTO rejection_rounds (id, case_id, round_number, rejection_date)
    VALUES (42, 'owned-legacy', 1, '2026-01-01');
    INSERT INTO documents (id, case_id, rejection_round_id, kind, filename)
    VALUES (84, 'owned-legacy', 42, 'rejection_notice', 'notice.pdf');
  `);

  initializeSchema(db);
  expect(db.prepare("SELECT user_id FROM cases WHERE id = 'owned-legacy'").pluck().get()).toBe("owner");
  expect(db.prepare("SELECT rejection_round_id FROM documents WHERE id = 84").pluck().get()).toBe(42);
  expect(db.pragma("foreign_key_check")).toEqual([]);
});

it("retires OTP challenges and preserves legacy account ownership across repeat migrations", () => {
  db.exec(`
    ALTER TABLE users DROP COLUMN password_hash;
    CREATE TABLE otp_challenges (id TEXT PRIMARY KEY NOT NULL) STRICT;
    INSERT INTO otp_challenges (id) VALUES ('expired-flow');
    INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test');
    INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ('session', 'owner', 123);
    INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, desired_outcome)
    VALUES ('legacy-account-case', 'owner', 'Medical', 'Legacy office', 0, 'Reimburse');
  `);

  initializeSchema(db);
  initializeSchema(db);
  expect(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'otp_challenges'").get()).toBeUndefined();
  expect(db.prepare("SELECT id, email, password_hash FROM users").get())
    .toEqual({ id: "owner", email: "owner@example.test", password_hash: null });
  expect(db.prepare("SELECT user_id FROM auth_sessions").pluck().get()).toBe("owner");
  expect(db.prepare("SELECT user_id FROM cases").pluck().get()).toBe("owner");
  expect(db.pragma("foreign_key_check")).toEqual([]);
});

it("seeds the synthetic case once and preserves recurring objections across rounds", () => {
  initializeSchema(db);
  db.exec("INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test')");
  seedDemo(db, "owner");
  seedDemo(db, "owner");

  expect(db.prepare(`
    SELECT is_synthetic, requires_human_review FROM cases WHERE id = 'JOS-2026-001-owner'
  `).get()).toEqual({ is_synthetic: 1, requires_human_review: 1 });

  expect(db.prepare(`
    SELECT r.round_number FROM objections o
    JOIN rejection_rounds r ON r.id = o.rejection_round_id
    WHERE o.case_id = 'JOS-2026-001-owner' AND o.objection_key = 'original-invoice'
    ORDER BY r.round_number
  `).pluck().all()).toEqual([1, 3]);
});

it("rejects evidence mappings to documents in a different case", () => {
  db.exec("INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test')");
  seedDemo(db, "owner");
  db.exec(`
    INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, desired_outcome)
    VALUES ('other', 'owner', 'Medical', 'Other office', 0, 'Reimburse');
    INSERT INTO documents (case_id, kind, filename) VALUES ('other', 'invoice', 'other.pdf');
  `);

  expect(() => db.exec(`
    INSERT INTO evidence_mappings (case_id, objection_id, document_id, page_number, extract)
    SELECT o.case_id, o.id, d.id, 1, 'extract' FROM objections o
    CROSS JOIN documents d WHERE d.case_id = 'other' LIMIT 1;
  `)).toThrow(/FOREIGN KEY constraint failed/);
});
