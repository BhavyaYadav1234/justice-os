import { caseListReply, caseReply, readApiReply, type CaseData, type Objection } from "../../server/src/apiContracts";
export type { CaseData, Citation, Evidence, Objection } from "../../server/src/apiContracts";

export function currentRound(data: CaseData) {
  return data.rounds.at(-1) ?? data.rounds[0];
}

export function toPaise(value: FormDataEntryValue | null): number | undefined {
  if (typeof value !== "string") return;
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export const money = (paise: number) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
}).format(paise / 100);
export const dateLabel = (date: string) => new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
}).format(new Date(date));

export const caseSessionExpired = "justiceos:session-expired";

export async function fetchCaseAction(caseId: string, path: string, options?: RequestInit) {
  const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}${path}`, { ...options, credentials: "include" });
  if (response.status === 401) window.dispatchEvent(new Event(caseSessionExpired));
  return response;
}

export async function requestCase(path: "/api/cases" | "/api/cases/load-sample", body?: FormData): Promise<CaseData> {
  const response = await fetch(path, { method: "POST", body, credentials: "include" });
  if (response.status === 401) window.dispatchEvent(new Event(caseSessionExpired));
  return readApiReply(response, caseReply, "Could not load the case. Try again.");
}

export async function listCases(cursor?: string | null, signal?: AbortSignal) {
  const query = cursor ? `?before=${encodeURIComponent(cursor)}` : "";
  const response = await fetch(`/api/cases${query}`, { credentials: "include", signal });
  if (response.status === 401) window.dispatchEvent(new Event(caseSessionExpired));
  return readApiReply(response, caseListReply, "Could not load saved cases.");
}

export async function loadCase(id: string, options?: RequestInit) {
  return readApiReply(await fetchCaseAction(id, "", options), caseReply, "Could not open the case.");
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
