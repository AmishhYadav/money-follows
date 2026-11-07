// Timezone-safe calendar helpers. Dates are plain `YYYY-MM-DD` strings and times
// `HH:MM` strings in the user's timezone; arithmetic runs on UTC so DST never
// shifts a day.

import type { LocalDate, LocalTime, Weekday } from './types.ts';

const pad = (n: number) => String(n).padStart(2, '0');

export function ymd(y: number, m: number, d: number): LocalDate {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function parts(date: LocalDate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

export function toUtc(date: LocalDate): number {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d);
}

export function fromUtc(ms: number): LocalDate {
  const dt = new Date(ms);
  return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: LocalDate, n: number): LocalDate {
  return fromUtc(toUtc(date) + n * 86_400_000);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function diffDays(a: LocalDate, b: LocalDate): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

export function weekdayOf(date: LocalDate): Weekday {
  const day = new Date(toUtc(date)).getUTCDay(); // 0 = Sunday
  return (day === 0 ? 7 : day) as Weekday;
}

export function startOfWeek(date: LocalDate, weekStart: Weekday = 1): LocalDate {
  const offset = (weekdayOf(date) - weekStart + 7) % 7;
  return addDays(date, -offset);
}

export function startOfMonth(date: LocalDate): LocalDate {
  const [y, m] = parts(date);
  return ymd(y, m, 1);
}

export function addMonths(date: LocalDate, n: number): LocalDate {
  const [y, m, d] = parts(date);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return ymd(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(d, lastDay));
}

export function daysInMonth(date: LocalDate): number {
  const [y, m] = parts(date);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function* eachDay(from: LocalDate, to: LocalDate): Generator<LocalDate> {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

export function minutes(t: LocalTime): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export function clock(mins: number): LocalTime {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** Normalise `9:5`, `09:05:00` or `0905` style input to `HH:MM`. */
export function normalizeTime(t: string): LocalTime {
  const s = t.trim();
  const m = /^(\d{1,2})[:.]?(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) throw new Error(`Invalid time: ${t}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error(`Invalid time: ${t}`);
  return `${pad(h)}:${pad(min)}`;
}

export interface ZonedNow {
  date: LocalDate;
  minutes: number;
  weekday: Weekday;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    fmtCache.set(timeZone, f);
  }
  return f;
}

function zonedParts(at: Date, timeZone: string) {
  const out: Record<string, number> = {};
  for (const p of zoneFormatter(timeZone).formatToParts(at)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return out as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** The wall-clock date and minute-of-day in `timeZone` at instant `at`. */
export function zonedNow(timeZone: string, at: Date = new Date()): ZonedNow {
  const p = zonedParts(at, timeZone);
  const date = ymd(p.year, p.month, p.day);
  return { date, minutes: p.hour * 60 + p.minute, weekday: weekdayOf(date) };
}

/** Offset of `timeZone` from UTC at instant `at`, in minutes (IST = +330). */
export function zoneOffset(timeZone: string, at: Date): number {
  const p = zonedParts(at, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The UTC instant of wall-clock `date time` in `timeZone`. */
export function zonedToUtc(date: LocalDate, time: LocalTime, timeZone: string): Date {
  const [y, m, d] = parts(date);
  const mins = minutes(time);
  const guess = Date.UTC(y, m - 1, d, Math.floor(mins / 60), mins % 60);
  let offset = zoneOffset(timeZone, new Date(guess));
  let instant = guess - offset * 60_000;
  const corrected = zoneOffset(timeZone, new Date(instant));
  if (corrected !== offset) {
    offset = corrected;
    instant = guess - offset * 60_000;
  }
  return new Date(instant);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function isLocalDate(s: unknown): s is LocalDate {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = parts(s);
  return m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Capture/import-facing name for the same strict calendar-date validator. */
export const isISODate = isLocalDate;

/** Current calendar day in the requested timezone (defaults to the device/runtime zone). */
export function todayISO(timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'): LocalDate {
  try {
    return zonedNow(timeZone).date;
  } catch {
    return zonedNow('UTC').date;
  }
}

// ─── Money Follows: periods and instants ────────────────────────────────────

const offsetCache = new Map<string, Map<number, number>>();

/**
 * The owner's local date of an ISO instant. Offsets are cached per hour, so mapping thousands
 * of transactions to days stays cheap.
 */
export function localDateOf(iso: string, timeZone: string): LocalDate {
  const ms = Date.parse(iso);
  const hour = Math.floor(ms / 3_600_000);
  let zone = offsetCache.get(timeZone);
  if (!zone) {
    zone = new Map();
    offsetCache.set(timeZone, zone);
  }
  let off = zone.get(hour);
  if (off === undefined) {
    off = zoneOffset(timeZone, new Date(hour * 3_600_000));
    if (zone.size > 50_000) zone.clear();
    zone.set(hour, off);
  }
  return fromUtc(ms + off * 60_000);
}

/** Minute of the day (0–1439) of an ISO instant in `timeZone`. */
export function localMinutesOf(iso: string, timeZone: string): number {
  return zonedNow(timeZone, new Date(iso)).minutes;
}

export interface Period {
  /** First day, inclusive. */
  start: LocalDate;
  /** Last day, inclusive. */
  end: LocalDate;
  /** Month that holds most of the period: "2026-11" (label it with this). */
  month: string;
}

/**
 * The budget period containing `date` when months start on `startDay` (1–28).
 * startDay 1 = calendar months; 25 = 25 Oct – 24 Nov, labelled November (most of its days).
 */
export function periodOf(date: LocalDate, startDay = 1): Period {
  const [y, m, d] = parts(date);
  const anchor = d >= startDay ? ymd(y, m, startDay) : addMonths(ymd(y, m, startDay), -1);
  return periodFrom(anchor, startDay);
}

function periodFrom(start: LocalDate, startDay: number): Period {
  const next = addMonths(start, 1); // same day-of-month next month (startDay ≤ 28, so it exists)
  const end = addDays(next, -1);
  const daysInStartMonth = daysInMonth(start) - startDay + 1;
  const daysInNextMonth = startDay - 1;
  const [ly, lm] = parts(daysInNextMonth > daysInStartMonth ? next : start);
  return { start, end, month: `${ly}-${String(lm).padStart(2, '0')}` };
}

/** The period `n` periods after (or before, when negative) the one starting at `start`. */
export function shiftPeriod(period: Period, n: number, startDay?: number): Period {
  const [y, m, d] = parts(period.start);
  const actualStartDay = startDay ?? d;
  return periodFrom(addMonths(ymd(y, m, actualStartDay), n), actualStartDay);
}

export function periodDays(period: Period): number {
  return diffDays(period.start, period.end) + 1;
}

/** Days left in the period counting `today` itself (today on the last day = 1). */
export function daysLeftIn(period: Period, today: LocalDate): number {
  if (today < period.start) return periodDays(period);
  if (today > period.end) return 0;
  return diffDays(today, period.end) + 1;
}

export function inPeriod(date: LocalDate, period: Period): boolean {
  return date >= period.start && date <= period.end;
}
