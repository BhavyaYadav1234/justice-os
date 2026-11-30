export interface AppealReadinessInput {
  // Include one entry per required item, including items still outstanding.
  requiredDocuments: readonly boolean[];
  rejectionGroundsAddressed: readonly boolean[];
  supportingEvidenceMapped: readonly boolean[];
  rulesVerified: readonly boolean[];
  procedureVerified: boolean;
  deadlineVerified: boolean;
}

function scoreChecklist(checklist: readonly boolean[], maximum: number): number {
  if (checklist.length === 0) return 0;

  const completed = checklist.filter((item) => item === true).length;
  return Math.floor((completed * maximum) / checklist.length);
}

export function calculateAppealReadinessScore(input: AppealReadinessInput) {
  const breakdown = {
    requiredDocuments: scoreChecklist(input.requiredDocuments, 30),
    rejectionGroundsAddressed: scoreChecklist(input.rejectionGroundsAddressed, 25),
    supportingEvidenceMapped: scoreChecklist(input.supportingEvidenceMapped, 20),
    rulesVerified: scoreChecklist(input.rulesVerified, 15),
    procedureAndDeadlineVerified: input.procedureVerified && input.deadlineVerified ? 10 : 0,
  };

  return {
    score: Object.values(breakdown).reduce((total, points) => total + points, 0),
    breakdown,
  };
}
