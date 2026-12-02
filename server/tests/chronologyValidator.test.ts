import { expect, it } from "vitest";
import { parseCalendarDate, validateChronology } from "../src/engines/chronologyValidator.js";

const events = {
  admission: "27/02/2024", discharge: "27-02-2024", claimSubmission: "2024-02-28", rejection: "2024-02-29",
};
const rule = { calendarDaysAfterRejection: 2 };

it("normalizes ISO and day-first dates across a leap day and allows same-day events", () => {
  expect(parseCalendarDate("29/02/2024")).toBe(parseCalendarDate("2024-02-29"));
  expect(validateChronology(events, { asOf: "2024-03-01", appealDeadline: rule })).toMatchObject({
    valid: true, normalizedEvents: { admission: "2024-02-27", discharge: "2024-02-27" },
    deadline: { status: "upcoming", dueDate: "2024-03-02", daysRemaining: 1 },
  });
});

it.each(["2023-02-29", "31/04/2026", "12-02/2026", "2026-13-01", "0000-01-01",
  "2026-04-01T00:00:00Z", "03/31/2026", "today", ""])("rejects invalid or unsupported date %s", (value) => {
  expect(parseCalendarDate(value)).toBeNull();
});

it("reports missing, invalid, and inverted events across gaps", () => {
  expect(validateChronology({
    admission: "2024-03-02", discharge: "2024-02-30", rejection: "2024-03-01",
  }, { asOf: "2024-03-01" })).toMatchObject({
    valid: false, invalidEvents: ["discharge"], missingEvents: ["claimSubmission"],
    outOfOrder: [{ earlier: "admission", later: "rejection" }],
    deadline: { status: "Verification required", dueDate: null, daysRemaining: null },
  });
});

it.each([
  ["2024-03-02", "due_today", 0],
  ["2024-03-03", "overdue", -1],
  ["2024-03-10", "overdue", -8],
])("computes signed days remaining as of %s", (asOf, status, daysRemaining) => {
  expect(validateChronology(events, { asOf, appealDeadline: rule }).deadline)
    .toEqual({ status, daysRemaining, dueDate: "2024-03-02" });
});

it("handles fixed dates and refuses missing, inconsistent, or out-of-range deadline inputs", () => {
  const asOf = "2024-02-29";
  expect(validateChronology(events, { asOf, appealDeadline: { dueDate: "01/03/2024" } }).deadline)
    .toEqual({ status: "upcoming", dueDate: "2024-03-01", daysRemaining: 1 });
  for (const appealDeadline of [{ dueDate: "2024-02-28" }, { dueDate: "2024-02-30" },
    { calendarDaysAfterRejection: -1 }, { calendarDaysAfterRejection: Number.MAX_SAFE_INTEGER }]) {
    expect(validateChronology(events, { asOf, appealDeadline }).deadline.status).toBe("Verification required");
  }
  expect(validateChronology({}, { asOf, appealDeadline: rule }).deadline.status).toBe("Verification required");
  expect(validateChronology({ rejection: "2024-02-30" }, { asOf, appealDeadline: { dueDate: "2024-03-01" } })
    .deadline.status).toBe("Verification required");
  expect(() => validateChronology(events, { asOf: "invalid", appealDeadline: rule })).toThrow(RangeError);
});

it("supports the last representable day and rejects an offset past it", () => {
  const late = { rejection: "30/12/9999" };
  const asOf = "9999-12-31";
  expect(validateChronology(late, { asOf, appealDeadline: { calendarDaysAfterRejection: 1 } }).deadline)
    .toEqual({ status: "due_today", dueDate: asOf, daysRemaining: 0 });
  expect(validateChronology(late, { asOf, appealDeadline: { calendarDaysAfterRejection: 2 } }).deadline)
    .toEqual({ status: "Verification required", dueDate: null, daysRemaining: null });
});
