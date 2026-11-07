// Writes and helpers for Activity: delete and Undo, duplicate, bulk edit, the review inbox,
// saved filters and Recently deleted. Screens call these; none of them touch the network.

import type { Category, Transaction } from '@core/types.ts';
import { newId, patchProfile, purge, putAll, remove, restore, useDB, type TableName } from '@/data/store';
import type { QuickAddPrefill } from '@/features/quickadd/store';

// ─── delete, duplicate ──────────────────────────────────────────────────────

/** Soft-delete a transaction with its lines, shares and receipts; the returned stamp is not needed for Undo. */
export function deleteTransaction(id: string): boolean {
  return remove('transactions', id) !== null;
}

export function undoDelete(id: string): void {
  restore('transactions', id);
}

/** Quick Add starting values for a copy of this transaction, dated today. */
export function duplicatePrefill(t: Transaction): QuickAddPrefill {
  return {
    duplicateOf: t.id,
    kind: t.kind === 'adjustment' ? 'expense' : t.kind,
    amount: Math.abs(t.amount),
    currency: t.currency,
    category_id: t.category_id,
    account_id: t.account_id,
    to_account_id: t.to_account_id,
    to_amount: t.to_amount,
    mode_id: t.mode_id,
    payee: t.payee,
    note: t.note,
    tags: t.tags,
    exclude_from_budget: t.exclude_from_budget,
    goal_id: t.goal_id,
    group_id: t.group_id,
  };
}

/** Quick Add can edit these; adjustments (a reconcile) are edited from their account. */
export const isEditable = (t: Transaction) => t.kind !== 'adjustment';

// ─── bulk edit ──────────────────────────────────────────────────────────────

export interface BulkResult {
  /** Rows actually changed. */
  changed: number;
  /** Rows left alone because the change does not make sense for them. */
  skipped: number;
  /** Puts every changed row back as it was. */
  undo: () => void;
}

function applyBulk(ids: readonly string[], change: (t: Transaction) => Partial<Transaction> | null): BulkResult {
  const rows = useDB.getState().rows.transactions;
  const before: Transaction[] = [];
  const after: Transaction[] = [];
  let skipped = 0;
  for (const id of ids) {
    const t = rows[id];
    if (!t || t.deleted_at) continue;
    const next = change(t);
    if (!next) {
      skipped++;
      continue;
    }
    if (!Object.keys(next).length) continue; // already as asked
    before.push(t);
    after.push({ ...t, ...next });
  }
  if (after.length) putAll(after.map((t) => ['transactions', t] as ['transactions', Transaction]));
  return {
    changed: after.length,
    skipped,
    undo: () => before.length && putAll(before.map((t) => ['transactions', t] as ['transactions', Transaction])),
  };
}

/** Set the category. An expense takes expense categories; income takes any (a refund files under an expense one). Transfers have none. */
export function bulkSetCategory(ids: readonly string[], category: Pick<Category, 'id' | 'kind'>): BulkResult {
  return applyBulk(ids, (t) => {
    if (t.kind === 'transfer' || t.kind === 'adjustment') return null;
    if (t.kind === 'expense' && category.kind !== 'expense') return null;
    return t.category_id === category.id ? {} : { category_id: category.id };
  });
}

/** Add tags to each (existing tags stay; duplicates are ignored, case aside). */
export function bulkAddTags(ids: readonly string[], tags: readonly string[]): BulkResult {
  const wanted = tags.map((t) => t.trim().replace(/^#+/, '')).filter(Boolean);
  return applyBulk(ids, (t) => {
    const have = new Set((t.tags ?? []).map((x) => x.toLowerCase()));
    const add = wanted.filter((x) => !have.has(x.toLowerCase()));
    return add.length ? { tags: [...(t.tags ?? []), ...add] } : {};
  });
}

/** Move to another account. A transfer cannot end up going from an account to itself. */
export function bulkSetAccount(ids: readonly string[], accountId: string): BulkResult {
  return applyBulk(ids, (t) => {
    if (t.kind === 'adjustment') return null;
    if (t.kind === 'transfer' && t.to_account_id === accountId) return null;
    return t.account_id === accountId ? {} : { account_id: accountId };
  });
}

export interface BulkDeleteResult {
  deleted: number;
  undo: () => void;
}

export function bulkDelete(ids: readonly string[]): BulkDeleteResult {
  const done: string[] = [];
  for (const id of ids) if (remove('transactions', id) !== null) done.push(id);
  return { deleted: done.length, undo: () => done.forEach((id) => restore('transactions', id)) };
}

// ─── the review inbox ───────────────────────────────────────────────────────

/** Rows waiting for review, newest first (input order). */
export const reviewItems = (txns: readonly Transaction[]): Transaction[] => txns.filter((t) => t.needs_review);

/** Accept = looked at and fine as it is. */
export function acceptReview(ids: readonly string[]): BulkResult {
  return applyBulk(ids, (t) => (t.needs_review ? { needs_review: false } : {}));
}

export function sourceLabel(t: Pick<Transaction, 'source' | 'meta'>): string {
  const last4 = typeof t.meta?.bank_last4 === 'string' ? ` · card ending ${t.meta.bank_last4}` : '';
  switch (t.source) {
    case 'sms': return `From an SMS${last4}`;
    case 'claude': return 'Added by Claude';
    case 'import': return 'From an import';
    case 'recurring': return 'Posted by a recurring bill';
    case 'shortcut': return 'From a Shortcut';
    default: return 'Added by hand';
  }
}

// ─── saved filters ──────────────────────────────────────────────────────────

export interface SavedFilter {
  id: string;
  name: string;
  query: string;
}

export function savedFilters(): SavedFilter[] {
  return useDB.getState().profile?.settings.saved_filters ?? [];
}

export function addSavedFilter(name: string, query: string): SavedFilter | null {
  const profile = useDB.getState().profile;
  const n = name.trim();
  const q = query.trim();
  if (!profile || !n || !q) return null;
  const filter = { id: newId(), name: n, query: q };
  patchProfile({ settings: { ...profile.settings, saved_filters: [...savedFilters(), filter] } });
  return filter;
}

export function removeSavedFilter(id: string): void {
  const profile = useDB.getState().profile;
  if (!profile) return;
  patchProfile({ settings: { ...profile.settings, saved_filters: savedFilters().filter((f) => f.id !== id) } });
}

// ─── Recently deleted ───────────────────────────────────────────────────────

/** The server purges tombstones after this many days. */
export const KEEP_DAYS = 30;
const DAY = 86_400_000;

export interface DeletedItem {
  table: TableName;
  id: string;
  kindLabel: string;
  title: string;
  subtitle: string;
  /** Minor units, for transactions. */
  amount: number | null;
  currency: string | null;
  deleted_at: string;
  daysLeft: number;
}

export const daysLeft = (deletedAt: string, now: Date): number =>
  Math.max(0, KEEP_DAYS - Math.floor((now.getTime() - Date.parse(deletedAt)) / DAY));

type Named = { id: string; name: string; deleted_at: string | null };
const NAMED: Array<{ table: TableName; label: string }> = [
  { table: 'accounts', label: 'Account' },
  { table: 'people', label: 'Person' },
  { table: 'groups', label: 'Group' },
  { table: 'goals', label: 'Goal' },
  { table: 'loans', label: 'Loan' },
  { table: 'recurrings', label: 'Recurring' },
  { table: 'templates', label: 'Favourite' },
  { table: 'rules', label: 'Rule' },
];

/**
 * Everything in Recently deleted, newest deletion first. Children that went with a parent (a
 * transaction's lines, a category's subcategories) are not listed on their own.
 */
export function deletedItems(rows: ReturnType<typeof useDB.getState>['rows'], now: Date): DeletedItem[] {
  const out: DeletedItem[] = [];
  const cats = rows.categories;
  for (const t of Object.values(rows.transactions)) {
    if (!t.deleted_at) continue;
    const cat = t.category_id ? cats[t.category_id] : undefined;
    out.push({
      table: 'transactions',
      id: t.id,
      kindLabel: t.kind === 'income' ? 'Income' : t.kind === 'transfer' ? 'Transfer' : t.kind === 'adjustment' ? 'Adjustment' : 'Expense',
      title: t.payee || cat?.name || (t.kind === 'transfer' ? 'Transfer' : 'Transaction'),
      subtitle: cat && t.payee ? cat.name : '',
      amount: Math.abs(t.amount),
      currency: t.currency,
      deleted_at: t.deleted_at,
      daysLeft: daysLeft(t.deleted_at, now),
    });
  }
  for (const c of Object.values(cats)) {
    if (!c.deleted_at) continue;
    const parent = c.parent_id ? cats[c.parent_id] : undefined;
    if (parent?.deleted_at === c.deleted_at) continue; // went with its parent
    out.push({ table: 'categories', id: c.id, kindLabel: 'Category', title: c.name, subtitle: '', amount: null, currency: null, deleted_at: c.deleted_at, daysLeft: daysLeft(c.deleted_at, now) });
  }
  for (const { table, label } of NAMED) {
    for (const r of Object.values(rows[table] as unknown as Record<string, Named>)) {
      if (!r.deleted_at) continue;
      out.push({ table, id: r.id, kindLabel: label, title: r.name, subtitle: '', amount: null, currency: null, deleted_at: r.deleted_at, daysLeft: daysLeft(r.deleted_at, now) });
    }
  }
  return out.sort((a, b) => (a.deleted_at < b.deleted_at ? 1 : a.deleted_at > b.deleted_at ? -1 : 0));
}

export function restoreItem(item: Pick<DeletedItem, 'table' | 'id'>): void {
  restore(item.table, item.id);
}

/** Delete for good. The caller confirms first. */
export function purgeItem(item: Pick<DeletedItem, 'table' | 'id'>): void {
  purge(item.table, item.id);
}
