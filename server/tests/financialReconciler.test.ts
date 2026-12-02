import { expect, it } from "vitest";
import { reconcileFinances } from "../src/engines/financialReconciler.js";

it("reconciles itemized paise and the reported balance exactly", () => {
  expect(reconcileFinances({
    claimedPaise: 35_000_000, approvedPaise: 15_000_000,
    invoiceItemsPaise: [20_000_001, 14_999_999], disputedPaise: 20_000_000,
  })).toMatchObject({
    invoiceTotalPaise: 35_000_000, expectedDisputedPaise: 20_000_000,
    reportedDisputedPaise: 20_000_000, discrepancies: [],
  });
});

it("reports invoice and disputed differences independently, with signed deltas", () => {
  expect(reconcileFinances({
    claimedPaise: 100, approvedPaise: 60, invoiceItemsPaise: [99], disputedPaise: 41,
  }).discrepancies).toEqual([
    { code: "invoice_total_mismatch", differencePaise: -1 },
    { code: "disputed_balance_mismatch", differencePaise: 1 },
  ]);
});

it("flags overapproval and a nonzero disputed balance", () => {
  expect(reconcileFinances({ claimedPaise: 200, approvedPaise: 201, disputedPaise: 1 })).toMatchObject({
    differencePaise: -1, expectedDisputedPaise: 0, discrepancies: [
      { code: "approved_exceeds_claimed", differencePaise: 1 },
      { code: "disputed_balance_mismatch", differencePaise: 1 },
    ],
  });
});

it("distinguishes missing totals from recorded zeros and rejects an overflowing sum", () => {
  expect(reconcileFinances({ claimedPaise: 0, approvedPaise: 0 }))
    .toMatchObject({ invoiceTotalPaise: null, reportedDisputedPaise: null });
  expect(reconcileFinances({ claimedPaise: 0, approvedPaise: 0, invoiceItemsPaise: [0], disputedPaise: 0 }))
    .toMatchObject({ invoiceTotalPaise: 0, reportedDisputedPaise: 0, discrepancies: [] });
  expect(() => reconcileFinances({ claimedPaise: 10, approvedPaise: 0,
    invoiceItemsPaise: [Number.MAX_SAFE_INTEGER, 1] })).toThrow(RangeError);
});

it.each([-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects invalid paise %s", (value) => {
  expect(() => reconcileFinances({ claimedPaise: value, approvedPaise: 0 })).toThrow(RangeError);
  expect(() => reconcileFinances({ claimedPaise: 10, approvedPaise: value })).toThrow(RangeError);
  expect(() => reconcileFinances({ claimedPaise: 10, approvedPaise: 0, invoiceItemsPaise: [value] }))
    .toThrow(RangeError);
  expect(() => reconcileFinances({ claimedPaise: 10, approvedPaise: 0, disputedPaise: value }))
    .toThrow(RangeError);
});

it("reports unobserved approval and empty line items without inventing a balance", () => {
  expect(reconcileFinances({ claimedPaise: 100, invoiceItemsPaise: [], disputedPaise: 10 }))
    .toMatchObject({
      approvedPaise: null, invoiceTotalPaise: null, expectedDisputedPaise: null,
      checks: { approval: "missing_input", invoice_total: "missing_input", disputed_balance: "missing_input" },
      discrepancies: [],
    });
});

it("separates established invoice discrepancies from an incomplete disputed-balance check", () => {
  expect(reconcileFinances({ claimedPaise: 100, invoiceItemsPaise: [30, 40] }))
    .toMatchObject({
      checks: { approval: "missing_input", invoice_total: "mismatch", disputed_balance: "missing_input" },
      discrepancies: [{ code: "invoice_total_mismatch", differencePaise: -30 }],
    });
  expect(reconcileFinances({ claimedPaise: 100, approvedPaise: 100, invoiceItemsPaise: [100], disputedPaise: 0 })
    .checks).toEqual({ approval: "match", invoice_total: "match", disputed_balance: "match" });
});
