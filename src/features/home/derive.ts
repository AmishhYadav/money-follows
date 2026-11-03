// Home's numbers. Phase 0 prototype: the budget maths here is deliberately simple and is replaced
// by core/budget.ts (wave 1, agent C) and core/recurrence.ts (wave 2, agent E). Keep the shapes.

import { useMemo } from 'react';
import { addDays, daysLeftIn, diffDays, periodDays, type Period } from '@core/dates.ts';
import { owedTotals, personBalances } from '@core/people.ts';
import type { Recurring } from '@core/types.ts';
import { useAccounts, useLedger, useTable, useToday, usePeriodSummary } from '@/data/hooks';

export type PaceStatus = 'under' | 'close' | 'over' | 'none';

export interface MonthView {
  spent: number;
  /** The overall limit for this period (an override wins), or null without a budget. */
  limit: number | null;
  /** Share of the period gone, 0–1 (today counts as gone). */
  elapsed: number;
  /** Expected spend by today minus actual: positive = under plan. */
  vsPlan: number;
  status: PaceStatus;
  /** Bills still to pay this period (not yet logged). */
  billsLeft: number;
  /** Per day for the rest of the period, after bills; null without a budget. */
  safeToday: number | null;
  daysLeft: number;
  topCategory: { id: string; amount: number } | null;
}

const OUTFLOW: Recurring['kind'][] = ['bill', 'subscription', 'emi'];

export function useMonthView(period: Period): MonthView {
  const today = useToday();
  const summary = usePeriodSummary(period);
  const budgets = useTable('budgets');
  const overrides = useTable('budget_overrides');
  const recurrings = useTable('recurrings');
  return useMemo(() => {
    const overall = Object.values(budgets).find((b) => !b.deleted_at && b.category_id === null && b.starts_on <= period.end);
    const override = overall
      ? Object.values(overrides).find((o) => !o.deleted_at && o.budget_id === overall.id && o.period_start === period.start)
      : undefined;
    const limit = overall ? (override?.amount ?? overall.amount) : null;
    const total = periodDays(period);
    const daysLeft = daysLeftIn(period, today);
    const elapsed = Math.min(1, Math.max(0, (total - daysLeft + 1) / total));
    const billsLeft = Object.values(recurrings)
      .filter((r) => !r.deleted_at && r.status === 'active' && OUTFLOW.includes(r.kind) && r.next_due <= period.end)
      .reduce((s, r) => s + r.amount, 0);
    let status: PaceStatus = 'none';
    let vsPlan = 0;
    let safeToday: number | null = null;
    if (limit) {
      vsPlan = Math.round(limit * elapsed) - summary.spent;
      status = summary.spent > limit ? 'over' : vsPlan >= 0 ? 'under' : 'close';
      safeToday = Math.max(0, Math.floor((limit - summary.spent - billsLeft) / Math.max(1, daysLeft)));
    }
    let topCategory: MonthView['topCategory'] = null;
    for (const [id, amount] of summary.bySpendCategory) if (id && (!topCategory || amount > topCategory.amount)) topCategory = { id, amount };
    return { spent: summary.spent, limit, elapsed, vsPlan, status, billsLeft, safeToday, daysLeft, topCategory };
  }, [budgets, overrides, recurrings, period, today, summary]);
}

export interface UpcomingBill {
  recurring: Recurring;
  due: string;
  /** Days from today (0 = today, negative = overdue). */
  inDays: number;
  trialEnds: boolean;
}

/** Bills, subscriptions and EMIs due in the next `days` days, overdue ones first. */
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

/** Owed to me / I owe, across everyone. */
export function useOwed() {
  const { txns } = useLedger();
  const shares = useTable('shares');
  const settlements = useTable('settlements');
  return useMemo(() => owedTotals(personBalances(txns, Object.values(shares), Object.values(settlements))), [txns, shares, settlements]);
}

/** Assets minus liabilities over the accounts that count toward net worth (base-currency accounts only for now). */
export function useNetWorth(base: string): number {
  const accounts = useAccounts();
  const { balances } = useLedger();
  return useMemo(
    () => accounts.reduce((s, a) => (a.include_in_net_worth && a.currency === base ? s + (balances.get(a.id) ?? 0) : s), 0),
    [accounts, balances, base],
  );
}
