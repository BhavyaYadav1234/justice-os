import { parseCalendarDate } from "./chronologyValidator.js";

const dayMs = 86_400_000;
const ombudsmanCapPaise = 50_00_000 * 100;

export interface EscalationTimeline {
  asOf: string;
  insuranceCase: boolean;
  sent?: string;
  received?: string;
  reply?: "none" | "unsatisfactory" | "resolved";
  replyDate?: string;
  parallelProceeding?: "yes" | "no";
  compensationPaise?: number;
}

function calendarDate(day: number) {
  return new Date(day * dayMs).toISOString().slice(0, 10);
}

function addMonths(day: number, months: number) {
  const date = new Date(day * dayMs);
  const originalDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  date.setUTCDate(Math.min(originalDay, date.getUTCDate()));
  return date.getTime() / dayMs;
}

type ChannelStatus = "Verify details" | "Next step" | "Filed" | "Available" | "Waiting" |
  "Resolved" | "Outside standard window" | "Check jurisdiction";

export function evaluateEscalation(input: EscalationTimeline) {
  const asOf = parseCalendarDate(input.asOf);
  if (asOf === null) throw new RangeError("Invalid escalation reference date");
  const sent = parseCalendarDate(input.sent ?? "");
  const received = parseCalendarDate(input.received ?? "");
  const replyDate = parseCalendarDate(input.replyDate ?? "");
  const verify = "Verify details" as const;
  const result: { officer: ChannelStatus; bima: ChannelStatus; ombudsman: ChannelStatus;
    bimaOn?: string; ombudsmanOn?: string; filingBy?: string } = {
    officer: verify, bima: verify, ombudsman: verify,
  };
  if (!input.insuranceCase) return result;
  if (sent === null) {
    if (!input.sent) result.officer = "Next step";
    return result;
  }
  if (sent > asOf || (input.received && (received === null || received < sent || received > asOf))) return result;
  result.officer = "Filed";
  if (input.reply === "resolved") return { ...result, bima: "Resolved", ombudsman: "Resolved" };

  let filingWindowStart: number | null = null;
  if (input.reply === "unsatisfactory") {
    if (replyDate === null || replyDate < (received ?? sent) || replyDate > asOf) return result;
    result.bima = "Available";
    filingWindowStart = replyDate;
  } else if (input.reply === "none" && received !== null) {
    const bimaDay = received + 14;
    result.bimaOn = calendarDate(bimaDay);
    result.bima = asOf >= bimaDay ? "Available" : "Waiting";
    const ombudsmanDay = addMonths(received, 1);
    result.ombudsmanOn = calendarDate(ombudsmanDay);
    if (asOf < ombudsmanDay) {
      result.ombudsman = "Waiting";
      return result;
    }
    filingWindowStart = addMonths(sent, 1);
  }

  if (filingWindowStart === null) return result;
  const filingBy = addMonths(filingWindowStart, 12);
  result.filingBy = calendarDate(filingBy);
  if (input.parallelProceeding === "yes" ||
      (input.compensationPaise !== undefined && input.compensationPaise > ombudsmanCapPaise)) {
    result.ombudsman = "Check jurisdiction";
  } else if (asOf > filingBy) {
    result.ombudsman = "Outside standard window";
  } else if (input.parallelProceeding === "no" && Number.isSafeInteger(input.compensationPaise) &&
      input.compensationPaise! >= 0) {
    result.ombudsman = "Available";
  }
  return result;
}
