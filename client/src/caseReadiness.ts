import type { AppealReadinessInput } from "../../server/src/engines/readinessScorer";
import { currentRound, type CaseData } from "./caseData";

export function matchingEvidence(data: CaseData, round: number, key: string) {
  return data.evidenceMappings.filter((mapping) => mapping.roundNumber === round && mapping.objectionKey === key);
}

export function caseChecklistItems(data: CaseData) {
  const current = currentRound(data);
  const grounds = current.objections;
  return {
    requiredDocuments: [
      { label: "Rejection notice", initial: data.documents.some((doc) => doc.kind === "rejection_notice") },
      { label: "Claim application", initial: data.documents.some((doc) => doc.filename === "Original_reimbursement_application.pdf") },
      { label: "Supporting documents complete", initial: false },
    ],
    rejectionGroundsAddressed: grounds.map((item) => ({ label: item.description, initial: Boolean(item.addressedAt) })),
    supportingEvidenceMapped: grounds.map((item) => ({
      label: item.description, initial: data.isSynthetic && !current.analysisMode && matchingEvidence(data, current.roundNumber, item.objectionKey).length > 0,
    })),
    rulesVerified: grounds.map((item) => ({ label: item.description, initial: item.ruleVerification === "Verified" })),
  };
}

export function initialReadinessChecks(groups: ReturnType<typeof caseChecklistItems>): AppealReadinessInput {
  return {
    requiredDocuments: groups.requiredDocuments.map((item) => item.initial),
    rejectionGroundsAddressed: groups.rejectionGroundsAddressed.map((item) => item.initial),
    supportingEvidenceMapped: groups.supportingEvidenceMapped.map((item) => item.initial),
    rulesVerified: groups.rulesVerified.map((item) => item.initial),
    procedureVerified: false, deadlineVerified: false,
  };
}
