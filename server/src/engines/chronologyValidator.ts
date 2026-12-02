const dayMilliseconds = 86_400_000;
const eventOrder = ["admission", "discharge", "claimSubmission", "rejection"] as const;
export type ClaimEvent = typeof eventOrder[number];

export type AppealDeadline = { dueDate: string } | { calendarDaysAfterRejection: number };

export interface ChronologyOptions {
  asOf: string;
  /** Supply a rule only after verifying its source and applicability. */
  appealDeadline?: AppealDeadline;
}

export type DeadlineResult =
  | { status: "Verification required"; dueDate: null; daysRemaining: null }
  | { status: "upcoming" | "due_today" | "overdue"; dueDate: string; daysRemaining: number };

export interface ChronologyResult {
  valid: boolean;
  normalizedEvents: Partial<Record<ClaimEvent, string>>;
  missingEvents: ClaimEvent[];
  invalidEvents: ClaimEvent[];
  outOfOrder: { earlier: ClaimEvent; later: ClaimEvent }[];
  deadline: DeadlineResult;
}

function formatCalendarDay(day: number): string {
  return new Date(day * dayMilliseconds).toISOString().slice(0, 10);
}

export function parseCalendarDate(value: string): number | null {
  const text = value.trim();
  const indian = /^(\d{2})([/-])(\d{2})\2(\d{4})$/.exec(text);
  const iso = indian ? `${indian[4]}-${indian[3]}-${indian[1]}` : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith("0000")) return null;
  const time = Date.parse(`${iso}T00:00:00.000Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== iso) return null;
  return time / dayMilliseconds;
}

export function validateChronology(
  events: Partial<Record<ClaimEvent, string>>,
  options: ChronologyOptions,
): ChronologyResult {
  const dates = new Map<ClaimEvent, number>();
  const missingEvents: ClaimEvent[] = [];
  const invalidEvents: ClaimEvent[] = [];
  const outOfOrder: { earlier: ClaimEvent; later: ClaimEvent }[] = [];
  for (const event of eventOrder) {
    const value = events[event];
    if (value === undefined || value.trim() === "") {
      missingEvents.push(event);
      continue;
    }
    const day = parseCalendarDate(value);
    if (day === null) {
      invalidEvents.push(event);
      continue;
    }
    for (const [earlier, earlierDay] of dates) {
      if (earlierDay > day) outOfOrder.push({ earlier, later: event });
    }
    dates.set(event, day);
  }

  const asOf = parseCalendarDate(options.asOf);
  if (asOf === null) throw new RangeError("Invalid countdown reference date");
  const rejection = dates.get("rejection");
  const rule = options.appealDeadline;
  let dueDay: number | null = null;
  if (rule && rejection !== undefined && "dueDate" in rule) {
    dueDay = parseCalendarDate(rule.dueDate);
  } else if (rule && rejection !== undefined && "calendarDaysAfterRejection" in rule &&
    Number.isSafeInteger(rule.calendarDaysAfterRejection) && rule.calendarDaysAfterRejection >= 0) {
    const lastDay = parseCalendarDate("9999-12-31")!;
    if (rule.calendarDaysAfterRejection <= lastDay - rejection) {
      dueDay = rejection + rule.calendarDaysAfterRejection;
    }
  }
  if (dueDay !== null && rejection !== undefined && dueDay < rejection) dueDay = null;

  const daysRemaining = dueDay === null ? null : dueDay - asOf;
  const deadline = daysRemaining === null || dueDay === null
    ? { status: "Verification required" as const, dueDate: null, daysRemaining: null }
    : {
      status: daysRemaining < 0 ? "overdue" as const : daysRemaining === 0 ? "due_today" as const : "upcoming" as const,
      dueDate: formatCalendarDay(dueDay),
      daysRemaining,
    };
  return {
    valid: missingEvents.length === 0 && invalidEvents.length === 0 && outOfOrder.length === 0,
    normalizedEvents: Object.fromEntries([...dates].map(([event, day]) => [event, formatCalendarDay(day)])),
    missingEvents, invalidEvents, outOfOrder, deadline,
  };
}
