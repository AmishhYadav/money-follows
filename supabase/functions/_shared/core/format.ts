// Small text formatters shared by the app, notifications and the connector.

import type { LocalDate, LocalTime } from './types.ts';
import { diffDays, minutes, parts, weekdayOf } from './dates.ts';

export type TimeFormat = '12h' | '24h';

export function fmtTime(t: LocalTime, format: TimeFormat = '12h'): string {
  const m = minutes(t);
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  if (format === '24h') return `${String(h).padStart(2, '0')}:${mm}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function weekdayName(date: LocalDate, short = false): string {
  const name = WEEKDAYS[weekdayOf(date) - 1];
  return short ? name.slice(0, 3) : name;
}

export function monthName(month: number, short = false): string {
  const name = MONTHS[month - 1];
  return short ? name.slice(0, 3) : name;
}

/** "2026-11" → "November" (adds the year when it isn't `currentYear`). */
export function fmtMonthKey(key: string, currentYear?: number, short = false): string {
  const [y, m] = key.split('-').map(Number);
  const name = monthName(m, short);
  return currentYear === undefined || y === currentYear ? name : `${name} ${y}`;
}

/** "Thu 23 Oct" */
export function fmtDateShort(date: LocalDate): string {
  const [, m, d] = parts(date);
  return `${weekdayName(date, true)} ${d} ${monthName(m, true)}`;
}

/** "23 Oct" or "23 Oct 2025" when not this year. */
export function fmtDayMonth(date: LocalDate, currentYear?: number): string {
  const [y, m, d] = parts(date);
  return currentYear === undefined || y === currentYear ? `${d} ${monthName(m, true)}` : `${d} ${monthName(m, true)} ${y}`;
}

/** "Thursday, 23 October" */
export function fmtDateLong(date: LocalDate): string {
  const [, m, d] = parts(date);
  return `${weekdayName(date)}, ${d} ${monthName(m)}`;
}

/** "Today", "Yesterday", "Tomorrow", a weekday within the week, else "Thu 23 Oct". */
export function fmtRelativeDay(date: LocalDate, today: LocalDate): string {
  const d = diffDays(today, date);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d > 1 && d < 7) return weekdayName(date);
  if (d < -1 && d > -7) return weekdayName(date);
  return fmtDateShort(date);
}

/** "today", "tomorrow", "in 6 days", "yesterday", "3 days ago" */
export function fmtCountdown(date: LocalDate, today: LocalDate): string {
  const d = diffDays(today, date);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d > 1) return `in ${d} days`;
  if (d === -1) return 'yesterday';
  return `${-d} days ago`;
}

/** "25 Oct – 24 Nov" */
export function fmtRange(start: LocalDate, end: LocalDate): string {
  return `${fmtDayMonth(start)} – ${fmtDayMonth(end)}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
