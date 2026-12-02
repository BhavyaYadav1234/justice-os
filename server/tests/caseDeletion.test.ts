import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createCaseDeletion } from "../src/db/caseDeletion.js";
import { initializeSchema } from "../src/db/schema.js";

let db: Database.Database;
let root: string;
let uploads: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "justice-os-delete-"));
  uploads = join(root, "uploads");
  mkdirSync(uploads);
  db = new Database(join(root, "data.sqlite"));
  initializeSchema(db);
  db.exec(`
    INSERT INTO users (id, email) VALUES ('owner', 'owner@example.com');
    INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, desired_outcome)
    VALUES ('test-case', 'owner', 'Medical', 'Office', 0, 'Reimburse');
    INSERT INTO audit_logs (case_id, action) VALUES ('test-case', 'case_created');
  `);
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

it.each([
  ["RAISE(ABORT, 'test veto')", "test veto"],
  ["RAISE(IGNORE)", "Case deletion did not complete"],
])("restores the original directory when SQLite blocks deletion with %s", (trigger, message) => {
  const live = join(uploads, "test-case");
  const file = join(live, "1.pdf");
  mkdirSync(live);
  writeFileSync(file, "original");
  db.prepare("INSERT INTO documents (case_id, kind, filename, storage_path) VALUES (?, ?, ?, ?)")
    .run("test-case", "supporting", "original.pdf", file);
  db.exec(`
    CREATE TRIGGER veto_delete BEFORE DELETE ON cases BEGIN
      SELECT ${trigger};
    END;
  `);
  const deleteCase = createCaseDeletion(db, uploads);

  expect(() => deleteCase("test-case", "owner")).toThrow(message);
  expect(readFileSync(file, "utf8")).toBe("original");
  expect(db.prepare("SELECT COUNT(*) FROM audit_logs").pluck().get()).toBe(1);
  expect(db.prepare("SELECT COUNT(*) FROM documents").pluck().get()).toBe(1);
});

it("recovers interrupted deletions according to the committed database state", () => {
  const namespace = createHash("sha256").update(db.name).digest("hex").slice(0, 24);
  const rollback = join(uploads, `.delete-${namespace}-test-case`);
  const committed = join(uploads, `.delete-${namespace}-deleted-case`);
  mkdirSync(rollback);
  mkdirSync(committed);
  writeFileSync(join(rollback, "1.pdf"), "restore");
  writeFileSync(join(committed, "1.pdf"), "purge");

  createCaseDeletion(db, uploads);

  expect(readFileSync(join(uploads, "test-case", "1.pdf"), "utf8")).toBe("restore");
  expect(existsSync(rollback)).toBe(false);
  expect(existsSync(committed)).toBe(false);
});
