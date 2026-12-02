import type Database from "better-sqlite3";

export const VERIFICATION_REQUIRED = "Verification required";

export interface Citation {
  documentId: string;
  pageNumber: number;
  extract: string;
}

export function hasGroundedExtract(
  source: Citation,
  pages: readonly { pageNumber: number; text: string }[],
): boolean {
  return Number.isSafeInteger(source.pageNumber) && source.pageNumber > 0 &&
    source.extract.trim().length > 0 && pages.some((page) =>
      page.pageNumber === source.pageNumber && page.text.includes(source.extract),
    );
}

export function createGroundingGuard(db: Database.Database, caseId: string) {
  const lookup = db.prepare<[string, string], { filename: string; kind: string; page_count: number | null }>(`
    SELECT filename, kind, page_count FROM documents
    WHERE case_id = ? AND id = ? AND storage_path IS NOT NULL
  `);

  return (
    source: Citation,
    upload: { filename: string; pages: readonly { pageNumber: number; text: string }[] },
    allowedKinds: readonly string[],
  ) => {
    const record = lookup.get(caseId, source.documentId);
    return record && record.filename === upload.filename && allowedKinds.includes(record.kind) &&
      record.page_count !== null && source.pageNumber <= record.page_count &&
      hasGroundedExtract(source, upload.pages)
      ? "Verified" as const : VERIFICATION_REQUIRED;
  };
}
