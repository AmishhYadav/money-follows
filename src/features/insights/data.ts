// What the Insights screens need beside the ledger. The reports themselves are core/reports.ts:
// this file builds the "books" they slice once (shared by every screen that asks), supplies the
// sentence writer that honours Hide amounts, and answers the small questions screens keep asking
// (week start, the window a report covers).

import { useMemo } from 'react';
import { addDays, shiftPeriod, type Period } from '@core/dates.ts';
import { buildBooks, withSay, wholeSay, type Books, type Say } from '@core/reports.ts';
import { currencySymbol } from '@core/money.ts';
import type { LocalDate, Weekday } from '@core/types.ts';
import { useLedger, useMoneyFormat, useMonthStart, usePeriod, useProfile, useTable, useTimeZone, useToday } from '@/data/hooks';
import { usePrefs } from '@/lib/prefs';

// One set of books serves every mounted Insights screen and the Home line: the inputs are compared
// by reference, so a change in the ledger rebuilds them once, not once per screen.
let last: { deps: unknown[]; books: Books } | null = null;

function sameDeps(a: unknown[], b: unknown[]) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** The ledger, ready for reports. Use `useReportBooks` for anything shown, so Hide amounts holds. */
export function useBooks(): Books {
  const { txns, dateOf, lines } = useLedger();
  const categories = useTable('categories');
  const modes = useTable('payment_modes');
  const timeZone = useTimeZone();
  const fmt = useMoneyFormat();
  return useMemo(() => {
    const deps = [txns, dateOf, lines, categories, modes, timeZone, fmt];
    if (last && sameDeps(last.deps, deps)) return last.books;
    const books = buildBooks({ txns, lines, dateOf, categories: Object.values(categories), modes: Object.values(modes), timeZone, fmt });
    last = { deps, books };
    return books;
  }, [txns, dateOf, lines, categories, modes, timeZone, fmt]);
}

/** Whole-rupee text for a sentence ("₹1,240"); dots when Hide amounts is on. */
export function useSay(): Say {
  const hidden = usePrefs((s) => s.hideAmounts);
  const fmt = useMoneyFormat();
  return useMemo(() => {
    if (hidden) {
      const mask = `${currencySymbol(fmt.currency, fmt.format)}••••`;
      return () => mask;
    }
    return wholeSay(fmt);
  }, [hidden, fmt]);
}

/** Books whose sentences are safe to show: they honour Hide amounts. */
export function useReportBooks(): Books {
  const books = useBooks();
  const say = useSay();
  return useMemo(() => withSay(books, say), [books, say]);
}

/** The period `offset` periods back (0 = current); never the future. */
export function useReportPeriod(offset: number): Period {
  return usePeriod(Math.min(0, offset));
}

/** Monday = 1 … Sunday = 7, from the profile's week start (0 = Sunday). */
export function useWeekStart(): Weekday {
  const ws = useProfile()?.week_start ?? 1;
  return (ws === 0 ? 7 : ws) as Weekday;
}

/** From the start of the period `periods - 1` back to today (or the current period's end). */
export function useWindow(periods: number): { from: LocalDate; to: LocalDate } {
  const today = useToday();
  const startDay = useMonthStart();
  const current = usePeriod(0);
  return useMemo(() => {
    const first = shiftPeriod(current, -(periods - 1), startDay);
    return { from: first.start, to: today < current.end ? today : current.end };
  }, [current, periods, startDay, today]);
}

/** The last `days` days up to and including today. */
export function useLastDays(days: number): { from: LocalDate; to: LocalDate } {
  const today = useToday();
  return useMemo(() => ({ from: addDays(today, -(days - 1)), to: today }), [today, days]);
}
