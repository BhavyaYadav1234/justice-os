import { describe, expect, it } from "vitest";
import {
  calculateAppealReadinessScore,
  type AppealReadinessInput,
} from "../src/engines/readinessScorer.js";

const empty: AppealReadinessInput = {
  requiredDocuments: [],
  rejectionGroundsAddressed: [],
  supportingEvidenceMapped: [],
  rulesVerified: [],
  procedureVerified: false,
  deadlineVerified: false,
};

describe("calculateAppealReadinessScore", () => {
  it("awards the exact weights for a fully verified appeal", () => {
    expect(calculateAppealReadinessScore({
      requiredDocuments: [true, true],
      rejectionGroundsAddressed: [true],
      supportingEvidenceMapped: [true],
      rulesVerified: [true],
      procedureVerified: true,
      deadlineVerified: true,
    })).toEqual({
      score: 100,
      breakdown: {
        requiredDocuments: 30,
        rejectionGroundsAddressed: 25,
        supportingEvidenceMapped: 20,
        rulesVerified: 15,
        procedureAndDeadlineVerified: 10,
      },
    });
  });

  it("gives no credit for empty checklists or for explicitly incomplete items", () => {
    expect(calculateAppealReadinessScore(empty).score).toBe(0);
    expect(calculateAppealReadinessScore({
      ...empty,
      requiredDocuments: [false],
      rejectionGroundsAddressed: [false],
      supportingEvidenceMapped: [false],
      rulesVerified: [false],
    }).score).toBe(0);
  });

  it("prorates each checklist independently and rounds down to whole points", () => {
    expect(calculateAppealReadinessScore({
      ...empty,
      requiredDocuments: [true, false, true],
      rejectionGroundsAddressed: [false, true, false],
      supportingEvidenceMapped: [true, false, false],
      rulesVerified: [false, true],
    })).toEqual({
      score: 41,
      breakdown: {
        requiredDocuments: 20,
        rejectionGroundsAddressed: 8,
        supportingEvidenceMapped: 6,
        rulesVerified: 7,
        procedureAndDeadlineVerified: 0,
      },
    });
  });

  it.each([[false, true], [true, false]])(
    "awards no submission points when only one check passes (%s, %s)",
    (procedureVerified, deadlineVerified) => {
      expect(calculateAppealReadinessScore({
        ...empty, procedureVerified, deadlineVerified,
      }).score).toBe(0);
    },
  );

  it("reserves the full checklist weight for a fully complete checklist", () => {
    const mostlyComplete = [...Array<boolean>(100).fill(true), false];
    expect(calculateAppealReadinessScore({
      ...empty,
      requiredDocuments: mostlyComplete,
    }).breakdown.requiredDocuments).toBe(29);
  });
});
