const dayMilliseconds = 86_400_000;
const eventOrder = ["admission", "discharge", "claimSubmission", "rejection"] as const;
type Event = typeof eventOrder[number];

export type AppealDeadline = { dueDate: string } | { calendarDaysAfterRejection: number };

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
  events: Partial<Record<Event, string>>,
  options: { asOf: string; appealDeadline?: AppealDeadline },
) {
  const dates = new Map<Event, number>();
  const missingEvents: Event[] = [];
  const invalidEvents: Event[] = [];
  const outOfOrder: { earlier: Event; later: Event }[] = [];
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
  if (rule && "dueDate" in rule) {
    dueDay = parseCalendarDate(rule.dueDate);
  } else if (rule && rejection !== undefined &&
    Number.isSafeInteger(rule.calendarDaysAfterRejection) && rule.calendarDaysAfterRejection >= 0) {
    const calculated = rejection + rule.calendarDaysAfterRejection;
    if (calculated <= parseCalendarDate("9999-12-31")!) dueDay = calculated;
  }
  if (dueDay !== null && rejection !== undefined && dueDay < rejection) dueDay = null;

  const daysRemaining = dueDay === null ? null : dueDay - asOf;
  const deadline = daysRemaining === null || dueDay === null
    ? { status: "Verification required" as const, dueDate: null, daysRemaining: null }
    : {
      status: daysRemaining < 0 ? "overdue" as const : daysRemaining === 0 ? "due_today" as const : "upcoming" as const,
      dueDate: new Date(dueDay * dayMilliseconds).toISOString().slice(0, 10),
      daysRemaining,
    };
  return {
    valid: missingEvents.length === 0 && invalidEvents.length === 0 && outOfOrder.length === 0,
    missingEvents, invalidEvents, outOfOrder, deadline,
  };
}
