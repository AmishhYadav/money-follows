// Budget hooks. They only gather what the store holds and hand it to core/budget.ts, which does
// every calculation, so Home, the Plan panel and the budget screen cannot disagree.

import { useMemo } from 'react';
import { shiftPeriod, type Period } from '@core/dates.ts';
import {
  categorySpent,
  childrenOf,
  evaluateBudgets,
  historyFromIndex,
  indexSpend,
  suggestBudgets,
  type BudgetEval,
  type BudgetSet,
  type SpendIndex,
  type Suggestions,
} from '@core/budget.ts';
import { roundMinor } from '@core/money.ts';
import { useLedger, useMonthStart, usePeriod, useTable, useToday } from '@/data/hooks';
import { usePlannedGoalsFor } from '@/features/goals/data';
import { useObligations } from '@/features/recurring/data';

/** Spending per period and category, from the shared ledger. */
export function useSpendIndex(): SpendIndex {
  const { txns, dateOf, lines, isExpenseCategory } = useLedger();
  const startDay = useMonthStart();
  return useMemo(() => indexSpend(txns, dateOf, lines, isExpenseCategory, startDay), [txns, dateOf, lines, isExpenseCategory, startDay]);
}

/** The overall budget and every category budget in force for `period`, evaluated. */
export function useBudgetSet(period: Period): BudgetSet {
  const index = useSpendIndex();
  const budgets = useTable('budgets');
  const overrides = useTable('budget_overrides');
  const categories = useTable('categories');
  const today = useToday();
  const startDay = useMonthStart();
  return useMemo(
    () =>
      evaluateBudgets({
        budgets: Object.values(budgets),
        overrides: Object.values(overrides),
        categories: Object.values(categories),
        index,
        period,
        today,
        startDay,
      }),
    [budgets, overrides, categories, index, period, today, startDay],
  );
}

/** Category id → its parent's id (null for a top-level category). */
export function useParentOf(): Map<string, string | null> {
  const categories = useTable('categories');
  return useMemo(() => new Map(Object.values(categories).filter((c) => !c.deleted_at).map((c) => [c.id, c.parent_id])), [categories]);
}

/**
 * Bills, subscriptions and EMIs still to pay in `period` (`obligationsIn` in core/recurrence.ts,
 * which counts monthly, weekly and repeat dues that haven't been paid yet).
 */
export function useReserved(period: Period): number {
  return useObligations(period);
}

/** Money the goals plan to take this period (core/goals.ts). */
export function usePlannedGoals(period: Period): number {
  return usePlannedGoalsFor(period);
}

/**
 * What the last three periods averaged for a category (null = all spending), counting only periods
 * that had any spending at all. 0 when there is no history yet. A hint under the amount field.
 */
export function useUsualSpend(categoryId: string | null): number {
  const index = useSpendIndex();
  const period = usePeriod();
  const startDay = useMonthStart();
  const categories = useTable('categories');
  return useMemo(() => {
    const kids = childrenOf(Object.values(categories).filter((c) => !c.deleted_at));
    let sum = 0;
    let months = 0;
    for (let k = 1; k <= 3; k++) {
      const entry = index.get(shiftPeriod(period, -k, startDay).start);
      if (!entry || entry.total <= 0) continue;
      months++;
      sum += categoryId ? categorySpent(entry, categoryId, kids) : entry.total;
    }
    return months ? roundMinor(sum / months) : 0;
  }, [index, period, startDay, categories, categoryId]);
}

export interface PastBudget {
  period: Period;
  ev: BudgetEval;
}

/** The budget as it stood in each of the `count` periods before `period` (newest first), where it existed. */
export function useBudgetHistory(categoryId: string | null, period: Period, count = 6): PastBudget[] {
  const index = useSpendIndex();
  const budgets = useTable('budgets');
  const overrides = useTable('budget_overrides');
  const categories = useTable('categories');
  const today = useToday();
  const startDay = useMonthStart();
  return useMemo(() => {
    const list = Object.values(budgets);
    const ovs = Object.values(overrides);
    const cats = Object.values(categories);
    const out: PastBudget[] = [];
    for (let k = 1; k <= count; k++) {
      const p = shiftPeriod(period, -k, startDay);
      const set = evaluateBudgets({ budgets: list, overrides: ovs, categories: cats, index, period: p, today, startDay });
      const ev = categoryId === null ? set.overall : set.categories.find((e) => e.categoryId === categoryId);
      if (ev) out.push({ period: p, ev });
    }
    return out;
  }, [budgets, overrides, categories, index, period, today, startDay, categoryId, count]);
}

/** What the setup wizard suggests from the three periods before the current one. */
export function useSuggestions(): Suggestions {
  const index = useSpendIndex();
  const period = usePeriod();
  const startDay = useMonthStart();
  const parentOf = useParentOf();
  return useMemo(
    () => suggestBudgets(historyFromIndex(index, period, 3, startDay, (id) => parentOf.get(id) ?? null)),
    [index, period, startDay, parentOf],
  );
}
