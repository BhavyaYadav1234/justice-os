export interface Citation {
  documentId: string;
  pageNumber: number;
  extract: string;
}
export interface Objection {
  objectionKey: string;
  category: string;
  description: string;
  addressedAt: string | null;
  ruleVerification: string;
  rule: Citation | null;
}
export interface Round {
  roundNumber: number;
  rejectionDate: string;
  submittedAt: string | null;
  correctiveAction: string | null;
  objections: readonly Objection[];
}
export interface CaseDocument {
  id: string;
  filename: string;
  kind: string;
  roundNumber: number | null;
  pages: { pageNumber: number; text: string }[];
  pdfUrl?: string;
}
export interface Evidence extends Omit<Citation, "documentId"> {
  roundNumber: number;
  objectionKey: string;
  documentId: string | number;
}
export interface CaseData {
  id: string;
  displayId?: string;
  institution: string;
  desiredOutcome: string;
  claimAmountPaise: number;
  disputedAmountPaise: number;
  isSynthetic: boolean;
  rounds: Round[];
  documents: CaseDocument[];
  evidenceMappings: Evidence[];
  replay: { objection: Objection; flag: string | null;
    priorCorrections: { roundNumber: number; documentId: number; submittedAt: string }[] }[];
  analysisMessage?: string;
  appealDraft?: string;
}

export const money = (paise: number) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
}).format(paise / 100);
export const dateLabel = (date: string) => new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
}).format(new Date(date));

export const caseSessionExpired = "justiceos:session-expired";

export async function fetchCaseAction(caseId: string, path: string, options?: RequestInit) {
  const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}${path}`, options);
  if (response.status === 401) window.dispatchEvent(new Event(caseSessionExpired));
  return response;
}

export async function requestCase(path: string, body?: FormData): Promise<CaseData> {
  const response = await fetch(path, { method: "POST", body });
  if (response.status === 401) window.dispatchEvent(new Event(caseSessionExpired));
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? "Could not load the case. Try again.");
  return result;
}

export function missingEvidence(objection: Objection, hasEvidence: boolean) {
  if (objection.addressedAt) return null;
  if (objection.objectionKey === "essentiality-certificate") {
    return "Essentiality certificate signed by the treating physician";
  }
  if (objection.objectionKey === "inadmissible-expenses") {
    return "Itemized list of disallowed expenses and the applicable requirement";
  }
  return hasEvidence ? null : "Supporting evidence for this objection";
}
