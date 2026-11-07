// Writes for categories and payment modes: add, edit, archive, reorder, merge and delete. Pure
// store functions (no React) so tests can run them. A merge or a delete that moves transactions
// is one undoable action: `undo()` puts every moved row back and restores the category.

import type { BudgetType, Category, CategoryKind, ColorName, ModeKey, PaymentMode } from '@core/types.ts';
import { patch, put, remove, restore, rowBase, useDB, type TableName } from '@/data/store';

// ─── categories ─────────────────────────────────────────────────────────────

export interface CategoryInput {
  name: string;
  kind: CategoryKind;
  parent_id: string | null;
  icon: string;
  color: ColorName;
  budget_type: BudgetType;
}

const liveCategories = () => Object.values(useDB.getState().rows.categories).filter((c) => !c.deleted_at);

export function createCategory(input: CategoryInput): Category {
  const siblings = liveCategories().filter((c) => c.parent_id === input.parent_id && c.kind === input.kind);
  const position = siblings.reduce((m, c) => Math.max(m, c.position), -1) + 1;
  const row: Category = {
    ...rowBase(),
    ...input,
    name: input.name.trim().slice(0, 40),
    system_key: null,
    archived: false,
    position,
  };
  put('categories', row);
  return row;
}

/** Edit a category. Its kind and place in the tree stay as they are: they decide what past transactions mean. */
export function updateCategory(id: string, input: Pick<CategoryInput, 'name' | 'icon' | 'color' | 'budget_type'>): void {
  patch('categories', id, { name: input.name.trim().slice(0, 40), icon: input.icon, color: input.color, budget_type: input.budget_type });
}

export function childrenOf(id: string): Category[] {
  return liveCategories().filter((c) => c.parent_id === id);
}

/**
 * Archive (or bring back) a category and its subcategories. Bringing a subcategory back also
 * brings back its archived parent, so it doesn't vanish. Returns the ids it changed, for Undo.
 */
export function setCategoryArchived(id: string, archived: boolean): string[] {
  const rows = useDB.getState().rows.categories;
  const self = rows[id];
  if (!self) return [];
  const ids = [id, ...childrenOf(id).map((c) => c.id)];
  if (!archived && self.parent_id && rows[self.parent_id]?.archived) ids.push(self.parent_id);
  const changed = ids.filter((i) => rows[i] && !rows[i].deleted_at && rows[i].archived !== archived);
  for (const i of changed) patch('categories', i, { archived });
  return changed;
}

/** Undo for `setCategoryArchived`: put the changed ids back the way they were. */
export function undoCategoryArchived(ids: string[], archived: boolean): void {
  for (const i of ids) patch('categories', i, { archived: !archived });
}

export function reorderCategories(ids: string[]): void {
  const rows = useDB.getState().rows.categories;
  ids.forEach((id, i) => {
    if (rows[id] && rows[id].position !== i) patch('categories', id, { position: i });
  });
}

export interface CategoryUsage {
  transactions: number;
  lines: number;
  /** Transactions and lines together; what has to find a new home. */
  total: number;
}

/** Live transactions and split lines per category id. */
export function usageByCategory(): Map<string, CategoryUsage> {
  const { rows } = useDB.getState();
  const out = new Map<string, CategoryUsage>();
  const bump = (id: string | null, key: 'transactions' | 'lines') => {
    if (!id) return;
    const u = out.get(id) ?? { transactions: 0, lines: 0, total: 0 };
    u[key]++;
    u.total++;
    out.set(id, u);
  };
  for (const t of Object.values(rows.transactions)) if (!t.deleted_at) bump(t.category_id, 'transactions');
  for (const l of Object.values(rows.transaction_lines)) if (!l.deleted_at) bump(l.category_id, 'lines');
  return out;
}

/** Usage of a category, plus its subcategories' when `withChildren`. */
export function categoryUsage(id: string, withChildren = false): CategoryUsage {
  const usage = usageByCategory();
  const ids = withChildren ? [id, ...childrenOf(id).map((c) => c.id)] : [id];
  const sum: CategoryUsage = { transactions: 0, lines: 0, total: 0 };
  for (const i of ids) {
    const u = usage.get(i);
    if (u) {
      sum.transactions += u.transactions;
      sum.lines += u.lines;
      sum.total += u.total;
    }
  }
  return sum;
}

// ─── merge ──────────────────────────────────────────────────────────────────

export type ChildrenPlan = 'keep' | 'absorb';

export interface MergePlan {
  sourceId: string;
  targetId: string;
  /** keep: subcategories move under the target. absorb: their rows go to the target too and they are removed with the source. */
  children: ChildrenPlan;
  counts: {
    transactions: number;
    lines: number;
    budgets: number;
    /** Payee memories, recurring rules and templates that point at the category. */
    others: number;
    subcategories: number;
  };
}

interface Move {
  table: TableName;
  id: string;
  field: string;
  from: unknown;
  to: unknown;
}

/** Why `target` can't take `source`'s place, or null when it can. */
export function mergeBlocker(sourceId: string, targetId: string): string | null {
  const cats = useDB.getState().rows.categories;
  const source = cats[sourceId];
  const target = cats[targetId];
  if (!source || source.deleted_at || !target || target.deleted_at) return 'That category is gone.';
  if (sourceId === targetId) return 'Pick a different category.';
  if (source.kind !== target.kind) return source.kind === 'expense' ? 'Expense categories can only merge into expense categories.' : 'Income categories can only merge into income categories.';
  if (target.parent_id === sourceId) return 'A category can’t merge into its own subcategory.';
  return null;
}

function collectMoves(sourceId: string, targetId: string, children: ChildrenPlan): { moves: Move[]; plan: MergePlan } {
  const { rows } = useDB.getState();
  const cats = Object.values(rows.categories).filter((c) => !c.deleted_at);
  const target = rows.categories[targetId];
  const kids = cats.filter((c) => c.parent_id === sourceId);
  // A subcategory can't hold subcategories: merging into one always takes the children's rows with it.
  const mode: ChildrenPlan = target.parent_id ? 'absorb' : children;
  const fromIds = new Set([sourceId, ...(mode === 'absorb' ? kids.map((c) => c.id) : [])]);
  const moves: Move[] = [];
  const counts = { transactions: 0, lines: 0, budgets: 0, others: 0, subcategories: kids.length };

  const point = (table: TableName, list: Array<{ id: string; deleted_at: string | null; category_id: string | null }>, count?: 'transactions' | 'lines' | 'others') => {
    for (const r of list) {
      if (r.deleted_at || !r.category_id || !fromIds.has(r.category_id)) continue;
      moves.push({ table, id: r.id, field: 'category_id', from: r.category_id, to: targetId });
      if (count) counts[count]++;
    }
  };
  point('transactions', Object.values(rows.transactions), 'transactions');
  point('transaction_lines', Object.values(rows.transaction_lines), 'lines');
  point('payees', Object.values(rows.payees), 'others');
  point('recurrings', Object.values(rows.recurrings), 'others');
  point('templates', Object.values(rows.templates), 'others');

  // A category has one budget. The source's takes the target's place only if the target has none.
  const budgets = Object.values(rows.budgets).filter((b) => !b.deleted_at);
  if (!budgets.some((b) => b.category_id === targetId)) {
    const mine = budgets.find((b) => b.category_id && fromIds.has(b.category_id));
    if (mine) {
      moves.push({ table: 'budgets', id: mine.id, field: 'category_id', from: mine.category_id, to: targetId });
      counts.budgets++;
    }
  }
  if (mode === 'keep') {
    for (const k of kids) moves.push({ table: 'categories', id: k.id, field: 'parent_id', from: sourceId, to: targetId });
  }
  return { moves, plan: { sourceId, targetId, children: mode, counts } };
}

/** What a merge would move, for the confirmation that shows the count first. Null when the merge isn't allowed. */
export function planMerge(sourceId: string, targetId: string, children: ChildrenPlan = 'keep'): MergePlan | null {
  if (mergeBlocker(sourceId, targetId)) return null;
  return collectMoves(sourceId, targetId, children).plan;
}

export interface MergeResult {
  plan: MergePlan;
  /** Put everything back: moved rows return to the old category, which is restored. */
  undo: () => void;
}

/**
 * Move a category's transactions, split lines, budget, payee memory, recurring rules and templates
 * to another category, then delete it (soft: it stays in Recently deleted). One undo reverses all.
 */
export function mergeCategory(sourceId: string, targetId: string, children: ChildrenPlan = 'keep'): MergeResult | null {
  if (mergeBlocker(sourceId, targetId)) return null;
  const { moves, plan } = collectMoves(sourceId, targetId, children);
  for (const m of moves) patch(m.table, m.id, { [m.field]: m.to } as never);
  const stamp = remove('categories', sourceId);
  return {
    plan,
    undo: () => {
      for (const m of moves) patch(m.table, m.id, { [m.field]: m.from } as never);
      if (stamp) restore('categories', sourceId);
    },
  };
}

/** Delete a category that nothing uses. Returns the Undo stamp. */
export function deleteUnusedCategory(id: string): string | null {
  if (categoryUsage(id, true).total > 0) return null;
  return remove('categories', id);
}

// ─── payment modes ──────────────────────────────────────────────────────────

const liveModes = () => Object.values(useDB.getState().rows.payment_modes).filter((m) => !m.deleted_at);

export function createMode(name: string, icon: string): PaymentMode {
  const position = liveModes().reduce((m, x) => Math.max(m, x.position), -1) + 1;
  const row: PaymentMode = { ...rowBase(), key: 'custom' satisfies ModeKey, name: name.trim().slice(0, 40), icon, archived: false, position };
  put('payment_modes', row);
  return row;
}

export function updateMode(id: string, name: string, icon: string): void {
  patch('payment_modes', id, { name: name.trim().slice(0, 40), icon });
}

export function setModeArchived(id: string, archived: boolean): void {
  patch('payment_modes', id, { archived });
}

export function reorderModes(ids: string[]): void {
  const rows = useDB.getState().rows.payment_modes;
  ids.forEach((id, i) => {
    if (rows[id] && rows[id].position !== i) patch('payment_modes', id, { position: i });
  });
}

/** Transactions, templates, payees, recurring rules and accounts that use a mode. */
export function modeUsage(id: string): { transactions: number; accounts: number; total: number } {
  const { rows } = useDB.getState();
  let transactions = 0;
  for (const t of Object.values(rows.transactions)) if (!t.deleted_at && t.mode_id === id) transactions++;
  let accounts = 0;
  for (const a of Object.values(rows.accounts)) if (!a.deleted_at && a.default_mode_id === id) accounts++;
  return { transactions, accounts, total: transactions + accounts };
}

/** Delete a custom mode nothing uses. Built-in modes (UPI, cash…) can only be archived. */
export function deleteMode(id: string): string | null {
  const mode = useDB.getState().rows.payment_modes[id];
  if (!mode || mode.key !== 'custom' || modeUsage(id).total > 0) return null;
  return remove('payment_modes', id);
}

export function setAccountDefaultMode(accountId: string, modeId: string | null): void {
  patch('accounts', accountId, { default_mode_id: modeId });
}
