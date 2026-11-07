import { beforeEach, describe, expect, it } from 'vitest';
import type { Category, Profile, Share, Transaction, TransactionLine } from '@core/types.ts';
import { emptyRows, markSending, useDB } from '@/data/store';
import {
  acceptReview, addSavedFilter, bulkAddTags, bulkDelete, bulkSetAccount, bulkSetCategory, daysLeft, deleteTransaction, deletedItems, duplicatePrefill,
  purgeItem, removeSavedFilter, restoreItem, reviewItems, savedFilters, sourceLabel, undoDelete,
} from '@/features/activity/data';
import { draftFromPrefill, saveDraft } from '@/features/quickadd/data';

const profile: Profile = {
  id: 'u', display_name: null, timezone: 'Asia/Kolkata', base_currency: 'INR', number_format: 'indian', month_start_day: 1, week_start: 1,
  upi_id: null, upi_name: null, settings: {}, onboarded_at: '2026-01-01T00:00:00Z',
};

const txn = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id, user_id: 'u', deleted_at: null, kind: 'expense', amount: 10000, currency: 'INR', fx_rate: 1, amount_base: 10000, account_id: 'hdfc',
  to_account_id: null, to_amount: null, category_id: 'food', payee_id: null, payee: null, mode_id: 'upi', occurred_at: '2026-11-04T06:00:00Z', note: null,
  tags: [], status: 'cleared', needs_review: false, source: 'manual', recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null,
  my_share: null, exclude_from_budget: false, dedupe_key: null, meta: {}, ...over,
});
const line = (id: string, transaction_id: string): TransactionLine => ({ id, user_id: 'u', deleted_at: null, transaction_id, category_id: 'food', amount: 50, note: null, position: 0 });
const share = (id: string, transaction_id: string): Share => ({ id, user_id: 'u', deleted_at: null, transaction_id, person_id: null, amount: 50 });
const cat = (id: string, kind: 'expense' | 'income', over: Partial<Category> = {}): Category => ({
  id, user_id: 'u', deleted_at: null, parent_id: null, name: id, kind, icon: 'x', color: 'gray', budget_type: 'flexible', system_key: null, archived: false, position: 0, ...over,
});

const rows = () => useDB.getState().rows;

beforeEach(() => {
  markSending(null);
  const r = emptyRows();
  r.transactions = {
    a: txn('a', { tags: ['x'] }),
    b: txn('b', { kind: 'income', category_id: 'salary' }),
    c: txn('c', { kind: 'transfer', category_id: null, account_id: 'hdfc', to_account_id: 'cash' }),
    d: txn('d', { needs_review: true, source: 'sms', meta: { bank_last4: '4821' } }),
    e: txn('e', { needs_review: true, source: 'claude', category_id: null }),
  };
  r.transaction_lines = { l1: line('l1', 'a') };
  r.shares = { s1: share('s1', 'a') };
  r.categories = { food: cat('food', 'expense'), salary: cat('salary', 'income'), pocket: cat('pocket', 'expense') };
  useDB.setState({ userId: 'u', profile, rows: r, outbox: [] });
});

describe('delete and Undo', () => {
  it('soft-deletes a transaction with its lines and shares, and Undo brings all back', () => {
    expect(deleteTransaction('a')).toBe(true);
    expect(rows().transactions.a.deleted_at).toBeTruthy();
    expect(rows().transaction_lines.l1.deleted_at).toBe(rows().transactions.a.deleted_at);
    expect(rows().shares.s1.deleted_at).toBe(rows().transactions.a.deleted_at);
    expect(deleteTransaction('a')).toBe(false); // already deleted
    undoDelete('a');
    expect(rows().transactions.a.deleted_at).toBeNull();
    expect(rows().transaction_lines.l1.deleted_at).toBeNull();
    expect(rows().shares.s1.deleted_at).toBeNull();
  });
});

describe('duplicate', () => {
  it('makes a prefill for a new transaction dated today with the same details', () => {
    const p = duplicatePrefill(txn('z', { payee: 'Chai', tags: ['t'], amount: 2000, note: 'n' }));
    expect(p).toMatchObject({ duplicateOf: 'z', kind: 'expense', amount: 2000, payee: 'Chai', tags: ['t'], note: 'n', category_id: 'food' });
    expect(p.editId).toBeUndefined();
    const d = draftFromPrefill(p, { today: '2026-11-05', timeZone: 'Asia/Kolkata', baseCurrency: 'INR', txns: { z: txn('z', { payee: 'Chai' }) }, defaults: { accountId: null, toAccountId: null, modeId: null } });
    expect(d.date).toBe('2026-11-05');
    const saved = saveDraft(d, { today: '2026-11-05', timeZone: 'Asia/Kolkata' });
    expect(saved.txn.id).not.toBe('z');
    expect(saved.before).toBeNull();
  });
});

describe('bulk edit', () => {
  it('sets a category on expenses with expense categories only, skips transfers, and Undo restores', () => {
    const r = bulkSetCategory(['a', 'b', 'c'], { id: 'pocket', kind: 'expense' });
    // a (expense) changes; b (income, any category allowed) changes; c (transfer) is skipped.
    expect(r).toMatchObject({ changed: 2, skipped: 1 });
    expect(rows().transactions.a.category_id).toBe('pocket');
    expect(rows().transactions.c.category_id).toBeNull();
    r.undo();
    expect(rows().transactions.a.category_id).toBe('food');
    expect(rows().transactions.b.category_id).toBe('salary');
  });

  it('does not file an expense under an income category', () => {
    const r = bulkSetCategory(['a'], { id: 'salary', kind: 'income' });
    expect(r).toMatchObject({ changed: 0, skipped: 1 });
    expect(rows().transactions.a.category_id).toBe('food');
  });

  it('adds tags without duplicating existing ones', () => {
    const r = bulkAddTags(['a', 'b'], ['X', '#trip']);
    expect(r.changed).toBe(2);
    expect(rows().transactions.a.tags).toEqual(['x', 'trip']);
    expect(rows().transactions.b.tags).toEqual(['X', 'trip']);
    expect(bulkAddTags(['a'], ['trip']).changed).toBe(0); // nothing new
  });

  it('moves to another account, never turning a transfer into account-to-itself', () => {
    expect(bulkSetAccount(['a', 'c'], 'cash')).toMatchObject({ changed: 1, skipped: 1 });
    expect(rows().transactions.a.account_id).toBe('cash');
    expect(rows().transactions.c.account_id).toBe('hdfc');
  });

  it('writes a bulk change in one store update (same stamp)', () => {
    bulkAddTags(['a', 'b'], ['q']);
    expect(rows().transactions.a.updated_at).toBe(rows().transactions.b.updated_at);
  });

  it('deletes many and Undo restores them with their children', () => {
    const r = bulkDelete(['a', 'b', 'a']);
    expect(r.deleted).toBe(2);
    expect(rows().transaction_lines.l1.deleted_at).toBeTruthy();
    r.undo();
    expect(rows().transactions.a.deleted_at).toBeNull();
    expect(rows().transactions.b.deleted_at).toBeNull();
    expect(rows().transaction_lines.l1.deleted_at).toBeNull();
  });
});

describe('review inbox', () => {
  it('lists rows that need review, and accept clears the mark (with Undo)', () => {
    expect(reviewItems(Object.values(rows().transactions)).map((t) => t.id).sort()).toEqual(['d', 'e']);
    const r = acceptReview(['d', 'e', 'a']);
    expect(r.changed).toBe(2); // 'a' was never waiting
    expect(rows().transactions.d.needs_review).toBe(false);
    expect(rows().transactions.d.source).toBe('sms'); // the origin is kept
    r.undo();
    expect(rows().transactions.d.needs_review).toBe(true);
  });
  it('says where a row came from', () => {
    expect(sourceLabel(rows().transactions.d)).toBe('From an SMS · card ending 4821');
    expect(sourceLabel(rows().transactions.e)).toBe('Added by Claude');
    expect(sourceLabel(rows().transactions.a)).toBe('Added by hand');
  });
});

describe('saved filters', () => {
  it('adds and removes searches on the profile', () => {
    const f = addSavedFilter(' Trip food ', 'cat:food #trip');
    expect(f).toMatchObject({ name: 'Trip food', query: 'cat:food #trip' });
    expect(savedFilters()).toHaveLength(1);
    expect(addSavedFilter('', 'x')).toBeNull();
    removeSavedFilter(f!.id);
    expect(savedFilters()).toHaveLength(0);
  });
});

describe('Recently deleted', () => {
  it('counts the days left of 30', () => {
    const now = new Date('2026-11-05T00:00:00Z');
    expect(daysLeft('2026-11-05T00:00:00Z', now)).toBe(30);
    expect(daysLeft('2026-10-30T00:00:00Z', now)).toBe(24);
    expect(daysLeft('2026-09-01T00:00:00Z', now)).toBe(0);
  });

  it('lists deleted roots only, newest first, and restore and purge work', () => {
    deleteTransaction('a'); // takes its line and share with it
    const gone = useDB.getState().rows.transactions.a.deleted_at!;
    useDB.setState((s) => ({ rows: { ...s.rows, categories: { ...s.rows.categories, pocket: { ...s.rows.categories.pocket, deleted_at: '2026-11-04T00:00:00Z' } } } }));
    const items = deletedItems(rows(), new Date());
    expect(items.map((i) => `${i.table}:${i.id}`)).toEqual(['transactions:a', 'categories:pocket']); // the transaction was deleted just now
    expect(items.find((i) => i.id === 'a')).toMatchObject({ amount: 10000, daysLeft: 30, deleted_at: gone });
    expect(items.some((i) => i.table === ('transaction_lines' as never))).toBe(false);

    restoreItem({ table: 'transactions', id: 'a' });
    expect(rows().transactions.a.deleted_at).toBeNull();
    expect(rows().shares.s1.deleted_at).toBeNull();

    purgeItem({ table: 'categories', id: 'pocket' });
    expect(rows().categories.pocket).toBeUndefined();
    expect(deletedItems(rows(), new Date())).toHaveLength(0);
  });

  it('does not list a subcategory that went with its parent', () => {
    const stamp = '2026-11-04T00:00:00Z';
    useDB.setState((s) => ({
      rows: {
        ...s.rows,
        categories: {
          ...s.rows.categories,
          parent: cat('parent', 'expense', { deleted_at: stamp }),
          kid: cat('kid', 'expense', { parent_id: 'parent', deleted_at: stamp }),
          lone: cat('lone', 'expense', { parent_id: 'food', deleted_at: '2026-11-03T00:00:00Z' }),
        },
      },
    }));
    expect(deletedItems(rows(), new Date()).map((i) => i.id).sort()).toEqual(['lone', 'parent']);
  });

  it('formats foreign currency amounts with their native currency minor amount, not amount_base', () => {
    useDB.setState((s) => ({
      rows: {
        ...s.rows,
        transactions: {
          ...s.rows.transactions,
          fx_txn: txn('fx_txn', {
            amount: -1250,
            amount_base: 104000,
            currency: 'USD',
            deleted_at: '2026-11-04T00:00:00Z',
          }),
        },
      },
    }));
    const items = deletedItems(rows(), new Date());
    const fxItem = items.find((i) => i.id === 'fx_txn');
    expect(fxItem).toBeDefined();
    expect(fxItem?.amount).toBe(1250);
    expect(fxItem?.currency).toBe('USD');
  });
});
