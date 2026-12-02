export interface FinancialReconciliationInput {
  claimedPaise: number;
  approvedPaise: number;
  invoiceItemsPaise?: readonly number[];
  disputedPaise?: number;
}

function amount(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a nonnegative safe integer in paise`);
  }
  return value;
}

export function reconcileFinances(input: FinancialReconciliationInput) {
  const claimedPaise = amount(input.claimedPaise, "Claimed amount");
  const approvedPaise = amount(input.approvedPaise, "Approved amount");
  const reportedDisputedPaise = input.disputedPaise === undefined
    ? null : amount(input.disputedPaise, "Disputed amount");
  const invoiceTotalPaise = input.invoiceItemsPaise?.reduce((total, item) =>
    amount(total + amount(item, "Invoice item"), "Invoice total"), 0) ?? null;
  const differencePaise = claimedPaise - approvedPaise;
  const discrepancies: { code: string; differencePaise: number }[] = [];

  if (differencePaise < 0) {
    discrepancies.push({ code: "approved_exceeds_claimed", differencePaise: -differencePaise });
  }
  if (invoiceTotalPaise !== null && invoiceTotalPaise !== claimedPaise) {
    discrepancies.push({ code: "invoice_total_mismatch", differencePaise: invoiceTotalPaise - claimedPaise });
  }
  // When the approval exceeds the claim, any reported disputed balance is already contradictory.
  // Compare against zero to report the excess disputed amount without overflowing safe integers.
  const expectedDisputedPaise = Math.max(0, differencePaise);
  if (reportedDisputedPaise !== null && reportedDisputedPaise !== expectedDisputedPaise) {
    discrepancies.push({
      code: "disputed_balance_mismatch", differencePaise: reportedDisputedPaise - expectedDisputedPaise,
    });
  }

  return { claimedPaise, approvedPaise, invoiceTotalPaise, differencePaise, expectedDisputedPaise,
    reportedDisputedPaise, discrepancies };
}
