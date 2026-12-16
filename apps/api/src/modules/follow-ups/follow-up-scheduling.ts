import type { FollowUpBusinessHours } from "./follow-up.types.ts";

const weekdayNumbers: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

function localMinuteOfWeek(date: Date, timeZone: string): { weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  const weekday = weekdayNumbers[values.get("weekday") ?? ""];
  const hour = Number(values.get("hour"));
  const minute = Number(values.get("minute"));
  if (!weekday || !Number.isInteger(hour) || !Number.isInteger(minute)) {
    throw new Error("Unable to resolve local time-zone parts.");
  }
  return { weekday, minute: hour * 60 + minute };
}

function parseClock(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  if (hours === undefined || minutes === undefined || !Number.isInteger(hours) || !Number.isInteger(minutes)) {
    throw new Error("Invalid business-hours clock value.");
  }
  return hours * 60 + minutes;
}

export function scheduleAtBusinessTime(
  scheduledAt: Date,
  timeZone: string,
  businessHours?: FollowUpBusinessHours,
): Date {
  if (!businessHours) return scheduledAt;
  const start = parseClock(businessHours.start);
  const end = parseClock(businessHours.end);
  const allowedWeekdays = new Set(businessHours.weekdays);

  const candidate = new Date(scheduledAt);
  candidate.setTime(Math.ceil(candidate.getTime() / 60_000) * 60_000);
  for (let minute = 0; minute <= 8 * 24 * 60; minute += 1) {
    const local = localMinuteOfWeek(candidate, timeZone);
    if (
      allowedWeekdays.has(local.weekday) &&
      local.minute >= start &&
      local.minute < end
    ) {
      return candidate;
    }
    candidate.setTime(candidate.getTime() + 60_000);
  }
  throw new Error("No business-hours execution window found within eight days.");
}

export function followUpTimeZone(
  tenantTimeZone: string,
  sequenceTimeZoneOverride: string | null,
): string {
  return sequenceTimeZoneOverride ?? tenantTimeZone;
}
