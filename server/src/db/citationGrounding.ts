import type Database from "better-sqlite3";
import { verifyGrounding, type Citation, type DocumentPage } from "../engines/groundingGuard.js";

export function createGroundingGuard(db: Database.Database, caseId: string) {
  const lookup = db.prepare<[string, string], { filename: string; kind: string; page_count: number | null }>(`
    SELECT filename, kind, page_count FROM documents
    WHERE case_id = ? AND id = ? AND storage_path IS NOT NULL
  `);

  return (
    source: Citation,
    upload: { filename: string; pages: readonly DocumentPage[] },
    allowedKinds: readonly string[],
  ) => {
    const record = lookup.get(caseId, source.documentId);
    return verifyGrounding(source, record && {
      id: source.documentId, caseId, filename: record.filename, kind: record.kind,
      pageCount: record.page_count, pages: upload.pages,
    }, { caseId, filename: upload.filename, allowedKinds });
  };
}
