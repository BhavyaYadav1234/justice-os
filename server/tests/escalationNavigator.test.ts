import { expect, it } from "vitest";
import { evaluateEscalation, type EscalationTimeline } from "../src/engines/escalationNavigator.js";

const grievance: EscalationTimeline = {
  asOf: "2024-02-14", insuranceCase: true, sent: "2024-01-30", received: "2024-01-31",
  reply: "none", parallelProceeding: "no", compensationPaise: 50_00_000 * 100,
};

it("requires insurance scope and a separate grievance date", () => {
  expect(evaluateEscalation({ ...grievance, insuranceCase: false })).toEqual({
    officer: "Verify details", bima: "Verify details", ombudsman: "Verify details",
  });
  expect(evaluateEscalation({ asOf: grievance.asOf, insuranceCase: true }).officer).toBe("Next step");
});

it("opens Bima Bharosa at two weeks and the Ombudsman at one calendar month", () => {
  expect(evaluateEscalation({ ...grievance, asOf: "2024-02-13" }).bima).toBe("Waiting");
  expect(evaluateEscalation(grievance)).toMatchObject({
    bima: "Available", bimaOn: "2024-02-14", ombudsman: "Waiting", ombudsmanOn: "2024-02-29",
  });
  expect(evaluateEscalation({ ...grievance, asOf: "2024-02-29" })).toMatchObject({
    ombudsman: "Available", filingBy: "2025-02-28",
  });
});

it("uses the reply receipt date for an unsatisfactory reply and checks jurisdiction", () => {
  const reply: EscalationTimeline = { ...grievance, reply: "unsatisfactory", replyDate: "2024-02-01" };
  expect(evaluateEscalation(reply)).toMatchObject({ bima: "Available", ombudsman: "Available", filingBy: "2025-02-01" });
  expect(evaluateEscalation({ ...reply, asOf: "2025-02-02" }).ombudsman).toBe("Outside standard window");
  expect(evaluateEscalation({ ...reply, parallelProceeding: "yes" }).ombudsman).toBe("Check jurisdiction");
  expect(evaluateEscalation({ ...reply, compensationPaise: 500_000_001 }).ombudsman).toBe("Check jurisdiction");
  expect(evaluateEscalation({ ...reply, compensationPaise: undefined }).ombudsman).toBe("Verify details");
  expect(evaluateEscalation({ ...reply, reply: "resolved" }).ombudsman).toBe("Resolved");
});

it("does not infer receipt or readiness from missing or inconsistent dates", () => {
  expect(evaluateEscalation({ ...grievance, received: undefined }).ombudsman).toBe("Verify details");
  expect(evaluateEscalation({ ...grievance, received: "2024-01-29" }).officer).toBe("Verify details");
  expect(evaluateEscalation({ ...grievance, reply: "unsatisfactory", replyDate: "2024-02-15" }).bima)
    .toBe("Verify details");
});
