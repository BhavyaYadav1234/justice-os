export const VERIFICATION_REQUIRED = "Verification required";

export interface Citation {
  documentId: string;
  pageNumber: number;
  extract: string;
}

export interface DocumentPage {
  pageNumber: number;
  text: string;
}

export interface GroundingDocument {
  id: string;
  caseId: string;
  filename: string;
  kind: string;
  pageCount: number | null;
  pages: readonly DocumentPage[];
}

export type GroundingResult = "Grounded" | typeof VERIFICATION_REQUIRED;

export function hasGroundedExtract(source: Citation, pages: readonly DocumentPage[]): boolean {
  return Number.isSafeInteger(source.pageNumber) && source.pageNumber > 0 &&
    source.extract.trim().length > 0 && pages.some((page) =>
      page.pageNumber === source.pageNumber && page.text.includes(source.extract),
    );
}

export function verifyGrounding(
  source: Citation,
  document: GroundingDocument | undefined,
  context: { caseId: string; filename: string; allowedKinds: readonly string[] },
): GroundingResult {
  return document && document.id === source.documentId && document.caseId === context.caseId &&
    document.filename === context.filename && context.allowedKinds.includes(document.kind) &&
    document.pageCount !== null && Number.isSafeInteger(document.pageCount) &&
    source.pageNumber <= document.pageCount && hasGroundedExtract(source, document.pages)
    ? "Grounded" : VERIFICATION_REQUIRED;
}
