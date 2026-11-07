// Home's numbers. The budget maths is core/budget.ts (this file only gathers inputs and shapes the
// result into `MonthView`); the bills, owed and net-worth helpers below are simple stand-ins that
// the providers of the Home slots (E, D, B) replace in wave 2.

import { useMemo } from 'react';
import { addDays, daysLeftIn, diffDays, type Period } from '@core/dates.ts';
import { forecastMonthEnd, pace, safeToSpend, type BudgetEval, type BudgetSet, type Forecast, type PeriodSpend, type Status } from '@core/budget.ts';
import { owedTotals, personBalances } from '@core/people.ts';
import type { LocalDate, Recurring } from '@core/types.ts';
import { useAccounts, useLedger, useTable, useToday } from '@/data/hooks';
import { useBudgetSet, usePlannedGoals, useParentOf, useReserved, useSpendIndex } from '@/features/budgets/select';

export type PaceStatus = Status | 'none';

export interface MonthView {
  period: Period;
  /** True when today is inside the period (not a closed month). */
  current: boolean;
  /** My share of spending in the period, the same figure Activity totals. */
  spent: number;
  /** The overall limit for this period (an override wins), or null without a budget. */
  limit: number | null;
  /** The limit plus what rolled over from earlier periods. */
  available: number | null;
  carry: number;
  /** Share of the period gone, 0–1 (today counts as gone; 1 once closed). */
  elapsed: number;
  /** Expected spend by today minus actual: positive = under plan. */
  vsPlan: number;
  status: PaceStatus;
  /** Bills still to pay this period (not yet logged). */
  billsLeft: number;
  /** Per day for the rest of the period, after bills and goal savings; null without a budget or once closed. */
  safeToday: number | null;
  daysLeft: number;
  /** The top-level category that took the most, sub-categories rolled in. */
  topCategory: { id: string; amount: number } | null;
  /** The overall budget in full, for the status line. */
  overall: BudgetEval | null;
  /** Where the period will end at the current pace; null when unreliable or closed. */
  forecast: Forecast | null;
  /** Every budget in force for the period (for alerts and lists). */
  set: BudgetSet;
}

/** Pure: everything Home's hero shows, from the evaluated budgets and the period's spending. */
export function buildMonthView(i: {
  set: BudgetSet;
  entry: PeriodSpend | undefined;
  period: Period;
  today: LocalDate;
  reserved: number;
  plannedGoals: number;
  parentOf: Map<string, string | null>;
}): MonthView {
  const { set, entry, period, today } = i;
  const overall = set.overall;
  const current = today >= period.start && today <= period.end;
  const spent = entry?.total ?? 0;
  const daysLeft = daysLeftIn(period, today);
  const p = overall?.pace ?? pace(0, period, today);
  const billsLeft = current ? i.reserved : 0;

  let topCategory: MonthView['topCategory'] = null;
  if (entry) {
    const byTop = new Map<string, number>();
    for (const [id, amount] of entry.byCategory) if (id) byTop.set(i.parentOf.get(id) ?? id, (byTop.get(i.parentOf.get(id) ?? id) ?? 0) + amount);
    for (const [id, amount] of byTop) if (amount > 0 && (!topCategory || amount > topCategory.amount)) topCategory = { id, amount };
  }

  let forecast: Forecast | null = null;
  let safeToday: number | null = null;
  if (overall && current) {
    safeToday = safeToSpend({ limit: overall.available, spent, reserved: billsLeft, plannedGoals: i.plannedGoals, daysLeft });
    const f = forecastMonthEnd({ spent, fixedSpent: entry?.fixed ?? 0, reserved: billsLeft, limit: overall.available, period, today });
    forecast = f.reliable ? f : null;
  }

  return {
    period,
    current,
    spent,
    limit: overall ? overall.limit : null,
    available: overall ? overall.available : null,
    carry: overall ? overall.carry : 0,
    elapsed: p.fraction,
    vsPlan: overall?.pace ? overall.pace.expected - spent : 0,
    status: overall ? overall.status : 'none',
    billsLeft,
    safeToday,
    daysLeft,
    topCategory,
    overall,
    forecast,
    set,
  };
}

export function useMonthView(period: Period): MonthView {
  const today = useToday();
  const set = useBudgetSet(period);
  const index = useSpendIndex();
  const parentOf = useParentOf();
  const reserved = useReserved(period);
  const plannedGoals = usePlannedGoals(period);
  return useMemo(
    () => buildMonthView({ set, entry: index.get(period.start), period, today, reserved, plannedGoals, parentOf }),
    [set, index, period, today, reserved, plannedGoals, parentOf],
  );
}

const OUTFLOW: Recurring['kind'][] = ['bill', 'subscription', 'emi'];

export interface UpcomingBill {
  recurring: Recurring;
  due: string;
  /** Days from today (0 = today, negative = overdue). */
  inDays: number;
  trialEnds: boolean;
}

/** Bills, subscriptions and EMIs due in the next `days` days, overdue ones first. Fallback until the `bills` slot (E) lands. */
export function useUpcoming(days = 7): UpcomingBill[] {
  const today = useToday();
  const recurrings = useTable('recurrings');
  return useMemo(() => {
    const until = addDays(today, days);
    const out: UpcomingBill[] = [];
    for (const r of Object.values(recurrings)) {
      if (r.deleted_at || r.status !== 'active' || !OUTFLOW.includes(r.kind)) continue;
      const trialEnds = !!r.trial_ends_on && r.trial_ends_on >= today && r.trial_ends_on <= until;
      const due = trialEnds ? r.trial_ends_on! : r.next_due;
      if (due > until) continue;
      out.push({ recurring: r, due, inDays: diffDays(today, due), trialEnds });
    }
    return out.sort((a, b) => a.due.localeCompare(b.due) || b.recurring.amount - a.recurring.amount);
  }, [recurrings, today, days]);
}

/** Owed to me / I owe, across everyone. Fallback until the `owed` slot (D) lands. */
export function useOwed() {
  const { txns } = useLedger();
  const shares = useTable('shares');
  const settlements = useTable('settlements');
  return useMemo(() => owedTotals(personBalances(txns, Object.values(shares), Object.values(settlements))), [txns, shares, settlements]);
}

/** Assets minus liabilities over the accounts that count toward net worth (base-currency accounts only). Fallback until the `accounts` slot (B) lands. */
export function useNetWorth(base: string): number {
  const accounts = useAccounts();
  const { balances } = useLedger();
  return useMemo(
    () => accounts.reduce((s, a) => (a.include_in_net_worth && a.currency === base ? s + (balances.get(a.id) ?? 0) : s), 0),
    [accounts, balances, base],
  );
}
