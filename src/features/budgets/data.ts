// Writes for budgets. Everything goes through the store's mutations, and each function returns an
// `undo` that puts the rows back, for the Undo toast.
//
// Rules this file keeps:
// - A standing amount changed "from now on" first pins the old amount onto the closed periods
//   (core `pinsForChange`), so a closed month never changes.
// - "This month only" writes an override for the one period and touches nothing else.
// - Deleting is a soft delete (Recently deleted keeps it for 30 days); overrides go with it.

import { pinsForChange } from '@core/budget.ts';
import type { Period } from '@core/dates.ts';
import type { Budget, BudgetOverride, BudgetType, Minor } from '@core/types.ts';
import { patch, put, putMany, remove, restore, rowBase, useDB } from '@/data/store';

export interface Saved {
  undo: () => void;
}

export type ChangeScope = 'from-now' | 'this-period';

export interface SaveBudgetInput {
  /** null = the overall monthly limit. */
  categoryId: string | null;
  amount: Minor;
  rollover: boolean;
  /** Category budgets only: fixed, flexible or non-monthly. It lives on the category. */
  type?: BudgetType;
  /** The current period: a new budget starts here, and a change is measured from here. */
  period: Period;
  startDay: number;
  /** For a budget that already exists and whose amount changes. Default: from now on. */
  scope?: ChangeScope;
}

const liveBudget = (categoryId: string | null): Budget | undefined =>
  Object.values(useDB.getState().rows.budgets).find((b) => !b.deleted_at && b.category_id === categoryId);

const liveOverride = (budgetId: string, periodStart: string): BudgetOverride | undefined =>
  Object.values(useDB.getState().rows.budget_overrides).find((o) => !o.deleted_at && o.budget_id === budgetId && o.period_start === periodStart);

/** Create a budget, or change the one this category already has. */
export function saveBudget(input: SaveBudgetInput): Saved {
  const { categoryId, amount, rollover, period } = input;
  const undos: Array<() => void> = [];
  const existing = liveBudget(categoryId);

  if (categoryId && input.type) {
    const cat = useDB.getState().rows.categories[categoryId];
    if (cat && cat.budget_type !== input.type) {
      const before = cat.budget_type;
      patch('categories', categoryId, { budget_type: input.type });
      undos.push(() => patch('categories', categoryId, { budget_type: before }));
    }
  }

  if (!existing) {
    const row: Budget = { ...rowBase(), category_id: categoryId, amount, rollover, starts_on: period.start };
    put('budgets', row);
    undos.push(() => remove('budgets', row.id));
  } else {
    if (existing.rollover !== rollover) {
      const before = existing.rollover;
      patch('budgets', existing.id, { rollover });
      undos.push(() => patch('budgets', existing.id, { rollover: before }));
    }
    if (amount !== existing.amount) {
      const current = liveOverride(existing.id, period.start);
      if (input.scope === 'this-period') {
        if (current) {
          const before = current.amount;
          patch('budget_overrides', current.id, { amount });
          undos.push(() => patch('budget_overrides', current.id, { amount: before }));
        } else {
          const row: BudgetOverride = { ...rowBase(), budget_id: existing.id, period_start: period.start, amount };
          put('budget_overrides', row);
          undos.push(() => remove('budget_overrides', row.id));
        }
      } else {
        const pins = pinsForChange({
          budget: existing,
          overrides: Object.values(useDB.getState().rows.budget_overrides),
          newAmount: amount,
          current: period,
          startDay: input.startDay,
        });
        if (pins.length) {
          const rows = pins.map((p): BudgetOverride => ({ ...rowBase(), budget_id: existing.id, period_start: p.period_start, amount: p.amount }));
          putMany('budget_overrides', rows);
          undos.push(() => rows.forEach((r) => remove('budget_overrides', r.id)));
        }
        // "From now on" includes this period, so a one-month override made earlier gives way.
        if (current) {
          remove('budget_overrides', current.id);
          undos.push(() => restore('budget_overrides', current.id));
        }
        const before = existing.amount;
        patch('budgets', existing.id, { amount });
        undos.push(() => patch('budgets', existing.id, { amount: before }));
      }
    } else if (input.scope === 'this-period') {
      // Back to the standing amount for this period: drop the override.
      const current = liveOverride(existing.id, period.start);
      if (current) {
        remove('budget_overrides', current.id);
        undos.push(() => restore('budget_overrides', current.id));
      }
    }
  }
  return { undo: () => [...undos].reverse().forEach((u) => u()) };
}

/** Put a period back on the standing amount. */
export function clearOverride(budgetId: string, periodStart: string): Saved | null {
  const current = liveOverride(budgetId, periodStart);
  if (!current) return null;
  remove('budget_overrides', current.id);
  return { undo: () => restore('budget_overrides', current.id) };
}

/** Delete a budget (and its overrides) to Recently deleted. */
export function deleteBudget(budgetId: string): Saved | null {
  if (!remove('budgets', budgetId)) return null;
  return { undo: () => restore('budgets', budgetId) };
}

export interface NewBudget {
  categoryId: string | null;
  amount: Minor;
  rollover?: boolean;
}

/** The setup wizard's confirmed lines, in one write. Categories that already have a budget are skipped. */
export function addBudgets(lines: NewBudget[], period: Period): { count: number; undo: () => void } {
  const taken = new Set(
    Object.values(useDB.getState().rows.budgets)
      .filter((b) => !b.deleted_at)
      .map((b) => b.category_id),
  );
  const rows: Budget[] = [];
  for (const l of lines) {
    if (taken.has(l.categoryId) || l.amount <= 0) continue;
    taken.add(l.categoryId);
    rows.push({ ...rowBase(), category_id: l.categoryId, amount: l.amount, rollover: l.rollover ?? false, starts_on: period.start });
  }
  putMany('budgets', rows);
  return { count: rows.length, undo: () => rows.forEach((r) => remove('budgets', r.id)) };
}
