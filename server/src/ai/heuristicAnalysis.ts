import { createHash } from "node:crypto";
import type { PipelineDocument } from "./rejectionPipeline.js";
import { createPiiRedactor } from "../security/piiRedactor.js";
import { VERIFICATION_REQUIRED, type Citation } from "../engines/groundingGuard.js";

const topics = [
  ["original-invoice", /\b(?:invoice|hospital bill)\b/i],
  ["essentiality-certificate", /\bessentiality certificate\b/i],
  ["payment-receipt", /\b(?:receipt|proof of payment)\b/i],
  ["signature", /\bsignature\b/i],
  ["discharge-summary", /\bdischarge summary\b/i],
] as const;

const signals = [
  ["Missing documentation", /\b(?:missing|absent|not (?:provided|attached|submitted|received|enclosed))\b/i],
  ["Documentation mismatch", /\b(?:mismatch|incomplete|unsigned|inconsistent)\b/i],
  ["Deadline-related rejection", /\b(?:late submission|past (?:the )?deadline|time[- ]barred)\b/i],
  ["Eligibility failure", /\b(?:not eligible|ineligible)\b/i],
  ["Financial discrepancy", /\b(?:inadmissible|disallowed|amount mismatch)\b/i],
  ["Procedural non-compliance", /\b(?:procedure not followed|non-compliance)\b/i],
  ["Insufficient rejection explanation", /\b(?:rejected|denied|declined)\s+(?:because|due to)\b/i],
] as const;

export function analyzePdfText(documents: readonly PipelineDocument[]) {
  const redactor = createPiiRedactor(documents.flatMap(({ pages }) => pages.map(({ text }) => text)));
  const excerpts = documents.flatMap((document) => document.pages.flatMap(({ pageNumber, text }) =>
    redactor.redact(text).split(/\r?\n|(?<=[.!?])\s+/)
      .map((line) => line.trim()).filter((line) => line.length > 0 && line.length <= 700)
      .map((extract) => ({ document, source: { documentId: document.id, pageNumber, extract } })),
  ));

  const objections = new Map<string, {
    objectionKey: string; category: typeof signals[number][0]; notice: Citation;
  }>();
  const evidenceMappings: { objectionKey: string; source: Citation }[] = [];
  const policyFindings: { objectionKey: string; rule: Citation | null; status: typeof VERIFICATION_REQUIRED }[] = [];
  for (const { document, source } of excerpts) {
    if (document.kind !== "rejection_notice" || !document.currentNotice) continue;
    const signal = signals.find(([, pattern]) => pattern.test(source.extract));
    if (!signal) continue;
    const topic = topics.find(([, pattern]) => pattern.test(source.extract));
    const wording = source.extract.toLowerCase().replace(/\[redacted_\w+_\d+\]/g, "").replace(/[^a-z ]/g, "");
    const objectionKey = topic?.[0] ?? `ground-${createHash("sha256").update(wording).digest("hex").slice(0, 16)}`;
    if (objections.has(objectionKey) || objections.size >= 12) continue;
    objections.set(objectionKey, { objectionKey, category: signal[0], notice: source });

    const match = topic?.[1];
    const supporting = match && excerpts.find(({ document, source }) =>
      document.kind === "supporting" && match.test(source.extract) &&
      /\b(?:attached|received|receipt|invoice (?:no\.?|number)|signed)\b/i.test(source.extract) &&
      !signals.some(([, pattern]) => pattern.test(source.extract)));
    if (supporting) evidenceMappings.push({ objectionKey, source: supporting.source });
    const policy = match && excerpts.find(({ document, source }) =>
      document.kind === "policy" && match.test(source.extract) &&
      /\b(?:must|required|shall|submit|attach)\b/i.test(source.extract));
    policyFindings.push({ objectionKey, rule: policy ? policy.source : null, status: VERIFICATION_REQUIRED });
  }

  return {
    objections: [...objections.values()], evidenceMappings, policyFindings, contradictions: [],
    appealDraft: [
      "Subject: Request for review of reimbursement rejection",
      "Dear Reviewing Officer,",
      "I request a written review of the reimbursement determination and clarification of the applicable requirements.",
      ...[...objections.values()].map(({ notice }) => `“${notice.extract}” (document ${notice.documentId}, p. ${notice.pageNumber})`),
      VERIFICATION_REQUIRED,
      "Sincerely,\n[Claimant name]",
    ].join("\n\n"),
    sourceVerification: null,
    restoreCitation: (source: Citation): Citation => ({ ...source, extract: redactor.rehydrate(source.extract) }),
  };
}
