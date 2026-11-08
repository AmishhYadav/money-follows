// Regressions for the lead's audit fixes (2026-11-08): FK-safe outbox order, Undo of an edited
// split, goal contributions cascading with their transaction, and rules staying out of edits.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { effectiveMoves, goalProgress } from '@core/goals.ts';
import { personBalances } from '@core/people.ts';
import { equalDraft } from '@core/splits.ts';
import type { Goal, GoalMove, Person, Profile, Rule, Transaction } from '@core/types.ts';
import { emptyRows, markSending, purge, put, putAll, remove, restore, rowBase, TABLES, useDB } from '@/data/store';
import { saveDraft, undoSaved, type Draft } from '@/features/quickadd/data';
import { quickAddSlots } from '@/features/quickadd/slots';
import { createPerson } from '@/features/people/data';
import { splitSlot } from '@/features/people/quickadd';
import { repeatSlot } from '@/features/recurring/quickadd';

const TZ = 'Asia/Kolkata';
const TODAY = '2026-11-05';
const NOW = new Date('2026-11-05T08:00:00Z');
const profile: Profile = {
  id: 'u', display_name: 'Amish', timezone: TZ, base_currency: 'INR', number_format: 'indian', month_start_day: 1, week_start: 1,
  upi_id: null, upi_name: null, settings: {}, onboarded_at: '2026-01-01T00:00:00Z',
};
const opts = { today: TODAY, timeZone: TZ, now: NOW };
const state = () => useDB.getState();
const live = <T extends { deleted_at: string | null }>(rows: Record<string, T>) => Object.values(rows).filter((r) => !r.deleted_at);
const draft = (over: Partial<Draft> = {}): Draft => ({
  kind: 'expense', amount: 90000, currency: 'INR', category_id: 'food', account_id: 'hdfc', to_account_id: null, mode_id: 'upi',
  payee: 'Dinner', note: '', date: TODAY, exclude_from_budget: false, ...over,
});

let a: Person;
let b: Person;

beforeEach(() => {
  markSending(null);
  useDB.setState({ userId: 'u', profile, rows: emptyRows(), outbox: [] });
  quickAddSlots.split = splitSlot as never;
  quickAddSlots.repeat = repeatSlot as never;
  a = createPerson({ name: 'A', upi_id: null, phone: null, color: 'blue', emoji: null, note: null });
  b = createPerson({ name: 'B', upi_id: null, phone: null, color: 'pink', emoji: null, note: null });
  useDB.setState({ outbox: [] });
});
afterEach(() => {
  for (const k of Object.keys(quickAddSlots)) delete quickAddSlots[k as keyof typeof quickAddSlots];
});

describe('putAll sends parents before children', () => {
  it('a Repeat save queues the recurring rule before the transaction that links to it', () => {
    saveDraft(draft({ payee: 'Spotify', amount: 11900, slots: { repeat: { id: crypto.randomUUID(), freq: 'monthly', interval: 1, autoPost: false } } }), opts);
    const order = state().outbox.filter((op) => op.kind === 'upsert').map((op) => op.table);
    expect(order.indexOf('recurrings')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('recurrings')).toBeLessThan(order.indexOf('transactions'));
  });

  it('orders any batch by TABLES and keeps the caller order within a table', () => {
    const txn = { ...rowBase(), id: 't1' } as unknown as Transaction;
    const share1 = { ...rowBase(), id: 's1', transaction_id: 't1', person_id: null, amount: 1 };
    const share2 = { ...rowBase(), id: 's2', transaction_id: 't1', person_id: null, amount: 1 };
    putAll([['shares', share1 as never], ['transactions', txn], ['shares', share2 as never]]);
    const ids = state().outbox.map((op) => op.rowId);
    expect(ids).toEqual(['t1', 's1', 's2']);
    expect(TABLES.indexOf('transactions')).toBeLessThan(TABLES.indexOf('shares'));
  });
});

describe('Undo of an edited split', () => {
  it('puts the shares back exactly as they were', () => {
    const added = saveDraft(draft({ slots: { split: equalDraft([a.id, b.id]) } }), opts);
    const edited = saveDraft(draft({ amount: 120000, slots: { split: { ...equalDraft([a.id]), saved: true } } }), { ...opts, editId: added.txn.id });
    const balances = () =>
      personBalances(Object.values(state().rows.transactions), Object.values(state().rows.shares), Object.values(state().rows.settlements));
    expect(balances().get(a.id)).toBe(60000);
    undoSaved(edited);
    const txn = state().rows.transactions[added.txn.id];
    expect(txn).toMatchObject({ amount: 90000, my_share: 30000 });
    const shares = live(state().rows.shares).filter((s) => s.transaction_id === txn.id).map((s) => [s.person_id, s.amount]);
    expect(shares.sort()).toEqual([[null, 30000], [a.id, 30000], [b.id, 30000]].sort());
    expect(balances().get(a.id)).toBe(30000);
    expect(balances().get(b.id)).toBe(30000);
  });
});

describe('goal contributions live and die with their transaction', () => {
  it('delete, restore and purge keep the goal honest', () => {
    const goal = { ...rowBase(), name: 'Goa', emoji: null, color: 'blue', target: 1000000, currency: 'INR', target_date: null, account_id: null, starting_amount: 0, completed_at: null, celebrated_at: null, archived: false, position: 0, note: null } as unknown as Goal;
    const txn = { ...rowBase(), kind: 'income', amount: 500000, currency: 'INR', fx_rate: 1, amount_base: 500000, my_share: null, deleted_at: null } as unknown as Transaction;
    const move = { ...rowBase(), goal_id: goal.id, transaction_id: txn.id, amount: 500000, occurred_at: NOW.toISOString(), note: null } as unknown as GoalMove;
    putAll([['goals', goal], ['transactions', txn], ['goal_moves', move]]);
    const saved = () => {
      const s = state().rows;
      const moves = effectiveMoves(Object.values(s.goal_moves), new Map(Object.entries(s.transactions)));
      return goalProgress([goal], moves).get(goal.id)?.saved;
    };
    expect(saved()).toBe(500000);
    remove('transactions', txn.id);
    expect(state().rows.goal_moves[move.id].deleted_at).not.toBeNull();
    expect(saved()).toBe(0);
    restore('transactions', txn.id);
    expect(saved()).toBe(500000);
    remove('transactions', txn.id);
    purge('transactions', txn.id);
    expect(state().rows.goal_moves[move.id]).toBeUndefined();
    expect(saved()).toBe(0);
  });
});

describe('rules shape new entries only', () => {
  it('an edit keeps what the owner picked', () => {
    const rule = {
      ...rowBase(), name: 'Card for Dinner', enabled: true, priority: 0, match: 'all',
      conditions: [{ field: 'payee', op: 'contains', value: 'dinner' }], actions: { payee: 'Dinner out' }, applied_count: 0,
    } as unknown as Rule;
    put('rules', rule);
    const added = saveDraft(draft(), opts);
    expect(added.txn.payee).toBe('Dinner out');
    // The owner changes the payee back by hand; the rule must not rename it again.
    const edited = saveDraft(draft({ payee: 'Dinner' }), { ...opts, editId: added.txn.id });
    expect(edited.txn.payee).toBe('Dinner');
  });
});

describe('Hide amounts in free text', () => {
  it('masks figures with a currency marker and leaves other numbers', async () => {
    const { maskMoneyInText } = await import('@/features/settings/privacy');
    const note = 'You spent ₹22,862 of your ₹22,000 budget. Rent: Rs. 8,000; savings ₹1.2L; trip $450.50 over 3 days in 2026.';
    const masked = maskMoneyInText(note, true);
    expect(masked).toBe('You spent ₹•••• of your ₹•••• budget. Rent: Rs. ••••; savings ₹••••; trip $•••• over 3 days in 2026.');
    expect(maskMoneyInText(note, false)).toBe(note);
    expect(maskMoneyInText('INR 85,000.00 credited', true)).toBe('INR •••• credited');
  });
});
