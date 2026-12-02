export interface FinancialReconciliationInput {
  claimedPaise: number;
  approvedPaise?: number;
  invoiceItemsPaise?: readonly number[];
  disputedPaise?: number;
}

type CheckStatus = "match" | "mismatch" | "missing_input";
type DiscrepancyCode = "approved_exceeds_claimed" | "invoice_total_mismatch" | "disputed_balance_mismatch";

export interface FinancialReconciliationResult {
  claimedPaise: number;
  approvedPaise: number | null;
  reportedDisputedPaise: number | null;
  invoiceTotalPaise: number | null;
  differencePaise: number | null;
  expectedDisputedPaise: number | null;
  checks: Record<"approval" | "invoice_total" | "disputed_balance", CheckStatus>;
  discrepancies: { code: DiscrepancyCode; differencePaise: number }[];
}

function compare(reported: number | null, expected: number | null): CheckStatus {
  if (reported === null || expected === null) return "missing_input";
  return reported === expected ? "match" : "mismatch";
}

function amount(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a nonnegative safe integer in paise`);
  }
  return value;
}

export function reconcileFinances(input: FinancialReconciliationInput): FinancialReconciliationResult {
  const claimedPaise = amount(input.claimedPaise, "Claimed amount");
  const approvedPaise = input.approvedPaise === undefined
    ? null : amount(input.approvedPaise, "Approved amount");
  const reportedDisputedPaise = input.disputedPaise === undefined
    ? null : amount(input.disputedPaise, "Disputed amount");
  const invoiceTotalPaise = input.invoiceItemsPaise?.length
    ? input.invoiceItemsPaise.reduce((total, item) =>
      amount(total + amount(item, "Invoice item"), "Invoice total"), 0) : null;
  const differencePaise = approvedPaise === null ? null : claimedPaise - approvedPaise;
  const discrepancies: FinancialReconciliationResult["discrepancies"] = [];

  if (differencePaise !== null && differencePaise < 0) {
    discrepancies.push({ code: "approved_exceeds_claimed", differencePaise: -differencePaise });
  }
  if (invoiceTotalPaise !== null && invoiceTotalPaise !== claimedPaise) {
    discrepancies.push({ code: "invoice_total_mismatch", differencePaise: invoiceTotalPaise - claimedPaise });
  }
  // When the approval exceeds the claim, any reported disputed balance is already contradictory.
  // Compare against zero to report the excess disputed amount without overflowing safe integers.
  const expectedDisputedPaise = differencePaise === null ? null : Math.max(0, differencePaise);
  if (reportedDisputedPaise !== null && expectedDisputedPaise !== null &&
    reportedDisputedPaise !== expectedDisputedPaise) {
    discrepancies.push({
      code: "disputed_balance_mismatch", differencePaise: reportedDisputedPaise - expectedDisputedPaise,
    });
  }

  return { claimedPaise, approvedPaise, invoiceTotalPaise, differencePaise, expectedDisputedPaise,
    reportedDisputedPaise, discrepancies,
    checks: {
      approval: differencePaise === null ? "missing_input" : differencePaise < 0 ? "mismatch" : "match",
      invoice_total: compare(invoiceTotalPaise, claimedPaise),
      disputed_balance: compare(reportedDisputedPaise, expectedDisputedPaise),
    },
  };
}
