import { expect, it } from "vitest";
import { createPiiRedactor } from "../src/security/piiRedactor.js";

it("masks Aadhaar, PAN, and phone formats and restores their exact original text", () => {
  const text = [
    "Aadhaar: 2345 6789 0123 and 345678901234",
    "PAN: ABCDE1234F and abcde4321f",
    "Mobile: +91 98765-43210 or 9876543210",
    "Landline: (011) 2345 6789",
    "International: +1 (415) 555-0132",
    "Claim amount: ₹3,50,000. Rejected on 2026-09-12.",
  ].join("\n");
  const redactor = createPiiRedactor([text]);
  const masked = redactor.redact(text);

  expect(masked).toBe([
    "Aadhaar: [REDACTED_AADHAAR_1] and [REDACTED_AADHAAR_2]",
    "PAN: [REDACTED_PAN_1] and [REDACTED_PAN_2]",
    "Mobile: [REDACTED_PHONE_1] or [REDACTED_PHONE_2]",
    "Landline: [REDACTED_PHONE_3]",
    "International: [REDACTED_PHONE_4]",
    "Claim amount: ₹3,50,000. Rejected on 2026-09-12.",
  ].join("\n"));
  expect(redactor.rehydrate(masked)).toBe(text);
});

it("reuses tokens within an analysis and preserves literal or unknown tokens", () => {
  const notice = "PAN ABCDE1234F";
  const policy = "Literal [REDACTED_PAN_1]; PAN ABCDE1234F";
  const redactor = createPiiRedactor([notice, policy]);

  expect(redactor.redact(notice)).toBe("PAN [REDACTED_PAN_2]");
  const masked = redactor.redact(policy);
  expect(masked).toBe("Literal [REDACTED_PAN_1]; PAN [REDACTED_PAN_2]");
  expect(redactor.rehydrate(masked)).toBe(policy);
  expect(redactor.rehydrate("[REDACTED_PAN_9]")).toBe("[REDACTED_PAN_9]");
  expect(createPiiRedactor([]).rehydrate("[REDACTED_PAN_2]")).toBe("[REDACTED_PAN_2]");
});
