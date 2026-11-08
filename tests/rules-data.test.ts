import { beforeEach, describe, expect, it } from 'vitest';
import type { Profile, Rule, Transaction } from '@core/types.ts';
import { emptyRows, useDB, putAll } from '@/data/store';
import { commitRuleBatch, computeRulePreview } from '@/features/rules/data';

const USER = 'rules-user';
const PROFILE = {
  id: USER, display_name: null, timezone: 'Asia/Kolkata', base_currency: 'INR', number_format: 'indian',
  month_start_day: 1, week_start: 1, upi_id: null, upi_name: null, settings: {}, onboarded_at: null,
} as Profile;

const rule = (over: Partial<Rule> = {}): Rule => ({
  id: 'rule-1', user_id: USER, name: 'Swiggy', enabled: true, priority: 10, match: 'all',
  conditions: [{ field: 'payee', op: 'contains', value: 'swiggy' }], actions: { category_id: 'cat-food', tags_add: ['takeout'] },
  applied_count: 4, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', deleted_at: null, ...over,
} as Rule);

const txn = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id, user_id: USER, deleted_at: null, kind: 'expense', amount: 10000, currency: 'INR', fx_rate: 1, amount_base: 10000,
  account_id: null, to_account_id: null, to_amount: null, category_id: null, payee_id: null, payee: 'Swiggy', mode_id: null,
  occurred_at: '2026-11-05T06:30:00.000Z', note: '', tags: [], status: 'cleared', needs_review: true, source: 'sms',
  recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
  dedupe_key: null, meta: {}, created_at: '2026-11-05T06:30:00.000Z', updated_at: '2026-11-05T06:30:00.000Z', ...over,
}) as Transaction;

const live = () => useDB.getState().rows;

beforeEach(() => {
  useDB.setState({ userId: USER, profile: PROFILE, rows: emptyRows(), outbox: [] });
  putAll([
    ['rules', rule()],
    ['transactions', txn('t1')],
    ['transactions', txn('t2', { note: 'keep me' })],
  ]);
});

describe('commitRuleBatch', () => {
  it('applies the batch and returns the count with an undo', () => {
    const changes = computeRulePreview();
    expect(changes).toHaveLength(2);
    const { count, undo } = commitRuleBatch(changes);
    expect(count).toBe(2);
    expect(typeof undo).toBe('function');
    expect(live().transactions.t1.category_id).toBe('cat-food');
    expect(live().transactions.t1.tags).toContain('takeout');
    expect(live().rules['rule-1'].applied_count).toBe(6);
  });

  it('undo puts back the previous values and the rule counter in one write', () => {
    const { undo } = commitRuleBatch(computeRulePreview());
    const opsBefore = useDB.getState().outbox.length;
    undo();
    expect(live().transactions.t1.category_id).toBeNull();
    expect(live().transactions.t1.tags).toEqual([]);
    expect(live().transactions.t2.category_id).toBeNull();
    expect(live().rules['rule-1'].applied_count).toBe(4);
    // 2 transactions + 1 rule, queued together
    expect(useDB.getState().outbox.length - opsBefore).toBe(3);
  });

  it('undo keeps an edit made to another field after the batch ran', () => {
    const { undo } = commitRuleBatch(computeRulePreview());
    putAll([['transactions', { ...live().transactions.t2, note: 'edited after' }]]);
    undo();
    expect(live().transactions.t2.note).toBe('edited after');
    expect(live().transactions.t2.category_id).toBeNull();
  });

  it('an empty batch does nothing and its undo is harmless', () => {
    const before = JSON.stringify(live());
    const { count, undo } = commitRuleBatch([]);
    expect(count).toBe(0);
    undo();
    expect(JSON.stringify(live())).toBe(before);
  });
});
