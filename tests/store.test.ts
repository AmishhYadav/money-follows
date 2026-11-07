import { beforeEach, describe, expect, it } from 'vitest';
import { applyOutbox, emptyRows, markSending, patch, purge, putAll, putMany, remove, restore, useDB } from '@/data/store';
import type { Share, Transaction, TransactionLine } from '@core/types.ts';
import { __test } from '@/data/sync';

const txn = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id, user_id: 'u', deleted_at: null, kind: 'expense', amount: 100, currency: 'INR', fx_rate: 1, amount_base: 100,
  account_id: null, to_account_id: null, to_amount: null, category_id: null, payee_id: null, payee: null, mode_id: null,
  occurred_at: '2026-11-03T06:00:00Z', note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
  recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
  dedupe_key: null, meta: {}, ...over,
});
const line = (id: string, transaction_id: string, deleted_at: string | null = null): TransactionLine => ({
  id, user_id: 'u', deleted_at, transaction_id, category_id: null, amount: 50, note: null, position: 0,
});
const share = (id: string, transaction_id: string): Share => ({ id, user_id: 'u', deleted_at: null, transaction_id, person_id: null, amount: 50 });

beforeEach(() => {
  markSending(null);
  const rows = emptyRows();
  rows.transactions = { a: txn('a'), b: txn('b') };
  rows.transaction_lines = { l1: line('l1', 'a'), l2: line('l2', 'a'), old: line('old', 'a', '2026-10-01T00:00:00Z') };
  rows.shares = { s1: share('s1', 'a') };
  useDB.setState({ userId: 'u', rows, outbox: [] });
});

describe('outbox', () => {
  it('merges quick edits to the same row into one write', () => {
    patch('transactions', 'a', { note: 'One' });
    patch('transactions', 'a', { note: 'Two' });
    const { outbox } = useDB.getState();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ kind: 'patch', rowId: 'a', patch: { note: 'Two' } });
  });

  it('never merges into the write that is being sent, so a quick second edit is not lost', () => {
    patch('transactions', 'a', { note: 'first' });
    markSending(useDB.getState().outbox[0].id);
    patch('transactions', 'a', { note: 'second' });
    const { outbox } = useDB.getState();
    expect(outbox).toHaveLength(2);
    expect(outbox[1]).toMatchObject({ patch: { note: 'second' } });
  });

  it('attaches updated_at timestamp to enqueued upsert operations in putAll and putMany', () => {
    const newTx1 = txn('t1', { note: 'Bulk 1' });
    const newTx2 = txn('t2', { note: 'Bulk 2' });
    delete (newTx1 as unknown as Record<string, unknown>).updated_at;
    delete (newTx2 as unknown as Record<string, unknown>).updated_at;

    putAll([['transactions', newTx1], ['transactions', newTx2]]);
    const { outbox, rows } = useDB.getState();
    const op1 = outbox.find((o) => o.rowId === 't1');
    const op2 = outbox.find((o) => o.rowId === 't2');
    expect(op1).toBeDefined();
    expect(op2).toBeDefined();
    if (op1 && op1.kind === 'upsert' && op2 && op2.kind === 'upsert') {
      expect(op1.row).toHaveProperty('updated_at');
      expect(op2.row).toHaveProperty('updated_at');
      expect(op1.row.updated_at).toBe(rows.transactions.t1.updated_at);
    } else {
      expect.fail('Expected upsert operations');
    }

    // Verify putMany behaves consistently
    const newTx3 = txn('t3', { note: 'Many 3' });
    putMany('transactions', [newTx3]);
    const op3 = useDB.getState().outbox.find((o) => o.rowId === 't3');
    if (op3 && op3.kind === 'upsert') {
      expect(op3.row).toHaveProperty('updated_at');
    } else {
      expect.fail('Expected upsert operation for op3');
    }
  });

  it('preserves updated_at during applyOutbox replay for putAll rows', () => {
    const newTx = txn('replayed_txn', { note: 'Needs timestamp' });
    delete (newTx as unknown as Record<string, unknown>).updated_at;
    putAll([['transactions', newTx]]);

    const server = emptyRows();
    const replayed = applyOutbox(server, null, useDB.getState().outbox);
    expect(replayed.rows.transactions.replayed_txn).toBeDefined();
    expect(replayed.rows.transactions.replayed_txn.updated_at).toBeDefined();
    expect(typeof replayed.rows.transactions.replayed_txn.updated_at).toBe('string');
  });
});

describe('soft delete', () => {
  it('stamps the row and its live children with one timestamp', () => {
    const stamp = remove('transactions', 'a');
    expect(stamp).toBeTruthy();
    const { rows, outbox } = useDB.getState();
    expect(rows.transactions.a.deleted_at).toBe(stamp);
    expect(rows.transaction_lines.l1.deleted_at).toBe(stamp);
    expect(rows.shares.s1.deleted_at).toBe(stamp);
    // A line deleted earlier keeps its own timestamp.
    expect(rows.transaction_lines.old.deleted_at).toBe('2026-10-01T00:00:00Z');
    expect(outbox.map((o) => o.rowId).sort()).toEqual(['a', 'l1', 'l2', 's1']);
    expect(outbox.every((o) => o.kind === 'patch')).toBe(true);
    expect(outbox[0]).toMatchObject({ kind: 'patch', patch: { deleted_at: stamp, updated_at: stamp } });
    expect(rows.transactions.b.deleted_at).toBeNull();
  });

  it('restores exactly the set that was deleted together', () => {
    remove('transactions', 'a');
    restore('transactions', 'a');
    const { rows, outbox } = useDB.getState();
    expect(rows.transactions.a.deleted_at).toBeNull();
    expect(rows.transaction_lines.l1.deleted_at).toBeNull();
    expect(rows.shares.s1.deleted_at).toBeNull();
    expect(rows.transaction_lines.old.deleted_at).toBe('2026-10-01T00:00:00Z');
    // Restore operations should patch deleted_at to null and update updated_at
    const restoreOps = outbox.slice(-4);
    expect(restoreOps.every((o) => o.kind === 'patch' && o.patch.deleted_at === null && typeof o.patch.updated_at === 'string')).toBe(true);
  });

  it('returns null for a row that is already deleted', () => {
    remove('transactions', 'a');
    expect(remove('transactions', 'a')).toBeNull();
  });

  it('purges for good with one delete op', () => {
    purge('transactions', 'a');
    const { rows, outbox } = useDB.getState();
    expect(rows.transactions.a).toBeUndefined();
    expect(rows.transaction_lines.l1).toBeUndefined();
    expect(outbox).toEqual([expect.objectContaining({ kind: 'delete', table: 'transactions', rowId: 'a' })]);
  });

  it('refuses writes to server-only tables', () => {
    expect(() => patch('net_worth_snapshots', 'x', {})).toThrow();
  });

  it('safely handles circular parent-child cascades without stack overflow', () => {
    useDB.setState((s) => ({
      rows: {
        ...s.rows,
        categories: {
          c1: { id: 'c1', user_id: 'u', deleted_at: null, parent_id: 'c2', name: 'Cat 1', kind: 'expense', icon: 'x', color: 'gray', budget_type: 'flexible', system_key: null, archived: false, position: 0 },
          c2: { id: 'c2', user_id: 'u', deleted_at: null, parent_id: 'c1', name: 'Cat 2', kind: 'expense', icon: 'x', color: 'gray', budget_type: 'flexible', system_key: null, archived: false, position: 1 },
        },
      },
    }));
    expect(() => remove('categories', 'c1')).not.toThrow();
    const { rows } = useDB.getState();
    expect(rows.categories.c1.deleted_at).toBeTruthy();
    expect(rows.categories.c2.deleted_at).toBeTruthy();
  });
});

describe('sync helpers', () => {
  it('re-applies queued changes over fresh server rows', () => {
    patch('transactions', 'a', { note: 'local' });
    const server = emptyRows();
    server.transactions = { a: txn('a', { note: 'server' }) };
    const merged = applyOutbox(server, null, useDB.getState().outbox);
    expect(merged.rows.transactions.a.note).toBe('local');
  });

  it('turns numeric strings from realtime into numbers', () => {
    expect(__test.normRow('transactions', { amount: '24000', fx_rate: '1.0000000000' })).toEqual({ amount: 24000, fx_rate: 1 });
  });

  it('drops tombstones older than a month', () => {
    const rows = emptyRows();
    rows.transactions = { old: txn('old', { deleted_at: '2020-01-01T00:00:00Z' }), live: txn('live') };
    const next = __test.dropOldTombstones(rows);
    expect(Object.keys(next.transactions)).toEqual(['live']);
  });
});
