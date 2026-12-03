import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import { initializeSchema } from "../src/db/schema.js";
import { verifyGrounding, VERIFICATION_REQUIRED } from "../src/engines/groundingGuard.js";
import { createGroundingGuard } from "../src/db/citationGrounding.js";

let db: Database.Database;
const upload = {
  filename: "Policy.pdf",
  pages: [
    { pageNumber: 1, text: "Introduction." },
    { pageNumber: 2, text: "Clause 4: Attach the original invoice." },
    { pageNumber: 3, text: "Unexpected third page text." },
  ],
};
const citation = { documentId: "1", pageNumber: 2, extract: "Attach the original invoice." };

beforeEach(() => {
  db = new Database(":memory:");
  initializeSchema(db);
  db.exec(`
    INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test'), ('other', 'other@example.test');
    INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, desired_outcome)
    VALUES ('owned', 'owner', 'Medical', 'Office', 0, 'Review'),
           ('other', 'other', 'Medical', 'Office', 0, 'Review');
    INSERT INTO documents (id, case_id, kind, filename, storage_path, page_count)
    VALUES (1, 'owned', 'policy', 'Policy.pdf', '/uploads/policy', 2),
           (2, 'other', 'policy', 'Policy.pdf', '/uploads/other', 2),
           (3, 'owned', 'policy', 'Policy.pdf', '/uploads/legacy', NULL),
           (4, 'owned', 'policy', 'Policy.pdf', NULL, 2);
  `);
});
afterEach(() => db.close());

it("verifies the exact, contiguous extract on the uploaded policy page", () => {
  expect(createGroundingGuard(db, "owned")(citation, upload, ["policy"])).toBe("Grounded");
});

it.each([
  { documentId: "2" }, { documentId: "3" }, { documentId: "4" }, { documentId: "999" },
  { pageNumber: 0 }, { pageNumber: 1.5 }, { pageNumber: 1 },
  { pageNumber: 3, extract: "Unexpected third page text." },
  { extract: "Clause 9: Attach the original invoice." }, { extract: " " },
])("requires verification for an unsupported citation %j", (change) => {
  expect(createGroundingGuard(db, "owned")({ ...citation, ...change }, upload, ["policy"]))
    .toBe(VERIFICATION_REQUIRED);
});

it("requires the exact uploaded filename and the expected document kind", () => {
  const guard = createGroundingGuard(db, "owned");
  expect(guard(citation, { ...upload, filename: "Another.pdf" }, ["policy"])).toBe(VERIFICATION_REQUIRED);
  expect(guard(citation, upload, ["supporting"])).toBe(VERIFICATION_REQUIRED);
});

it("preserves existing documents while migrating page counts", () => {
  db.exec("ALTER TABLE documents DROP COLUMN page_count");
  initializeSchema(db);
  initializeSchema(db);
  expect(db.prepare("SELECT page_count FROM documents WHERE id = 1").pluck().get()).toBeNull();
  expect(db.prepare("SELECT filename FROM documents WHERE id = 1").pluck().get()).toBe("Policy.pdf");
  expect(createGroundingGuard(db, "owned")(citation, upload, ["policy"])).toBe(VERIFICATION_REQUIRED);
});

it("checks trusted document identity and case even when two uploads have identical content", () => {
  const document = { ...upload, id: "1", caseId: "owned", kind: "policy", pageCount: 2 };
  const context = { caseId: "owned", filename: upload.filename, allowedKinds: ["policy"] };
  expect(verifyGrounding(citation, document, context)).toBe("Grounded");
  expect(verifyGrounding(citation, { ...document, id: "2" }, context)).toBe(VERIFICATION_REQUIRED);
  expect(verifyGrounding(citation, { ...document, caseId: "other" }, context)).toBe(VERIFICATION_REQUIRED);
  expect(verifyGrounding(citation, { ...document, pageCount: Infinity }, context)).toBe(VERIFICATION_REQUIRED);
});
