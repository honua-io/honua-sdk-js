/** Wall-clock dates and times in an IANA time zone, for `<honua-sun-study>`. */

const MILLISECONDS_PER_MINUTE = 60_000;
const MILLISECONDS_PER_SECOND = 1000;
const MINUTES_PER_HOUR = 60;
export const MINUTES_PER_DAY = 1440;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_TIME = /^(\d{1,2}):(\d{2})$/;

/** The viewer's time zone, or UTC where the runtime does not report one. */
export function viewerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** `zone` when the runtime knows it; otherwise the viewer's time zone. */
export function knownTimeZone(zone: string | null): string {
  if (!zone) return viewerTimeZone();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return viewerTimeZone();
  }
}

/** Minutes the zone is ahead of UTC at `instant`. */
export function zoneOffsetMinutes(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((entry) => entry.type === type)?.value);
  const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  const wholeSecond = Math.floor(instant / MILLISECONDS_PER_SECOND) * MILLISECONDS_PER_SECOND;
  return Math.round((wall - wholeSecond) / MILLISECONDS_PER_MINUTE);
}

/** The instant a wall clock in `timeZone` reads `minutes` past midnight on `isoDate` (`YYYY-MM-DD`). */
export function zonedInstant(isoDate: string, minutes: number, timeZone: string): Date {
  const match = ISO_DATE.exec(isoDate);
  if (!match || !Number.isFinite(minutes))
    throw new RangeError("A zoned instant needs a YYYY-MM-DD date and finite minutes.");
  const wall = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + minutes * MILLISECONDS_PER_MINUTE;
  const firstGuess = wall - zoneOffsetMinutes(wall, timeZone) * MILLISECONDS_PER_MINUTE;
  return new Date(wall - zoneOffsetMinutes(firstGuess, timeZone) * MILLISECONDS_PER_MINUTE);
}

/** `"UTC+05:30"`, `"UTC−10:00"`. */
export function utcOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "−" : "+";
  const absolute = Math.abs(offsetMinutes);
  return `UTC${sign}${clockText(absolute)}`;
}

/** `"HH:MM"` for minutes past midnight. */
export function clockText(minutes: number): string {
  const whole = Math.round(minutes);
  return `${String(Math.floor(whole / MINUTES_PER_HOUR)).padStart(2, "0")}:${String(whole % MINUTES_PER_HOUR).padStart(2, "0")}`;
}

/** Minutes past midnight for `"HH:MM"`, or `undefined`. */
export function parseClockTime(value: string | null): number | undefined {
  const match = CLOCK_TIME.exec(value ?? "");
  if (!match) return undefined;
  const minutes = Number(match[1]) * MINUTES_PER_HOUR + Number(match[2]);
  return Number(match[2]) < MINUTES_PER_HOUR && minutes < MINUTES_PER_DAY ? minutes : undefined;
}

/** Today's date (`YYYY-MM-DD`) on the wall clock of `timeZone`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + zoneOffsetMinutes(now.getTime(), timeZone) * MILLISECONDS_PER_MINUTE);
  return shifted.toISOString().slice(0, "YYYY-MM-DD".length);
}

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(value: string | null): value is string {
  const match = ISO_DATE.exec(value ?? "");
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().startsWith(value as string);
}
