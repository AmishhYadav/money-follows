import { describe, expect, it } from 'vitest';
import type { Settlement, Share, Transaction } from '@core/types.ts';
import { owedTotals, personBalances } from '@core/people.ts';

let n = 0;
const id = () => `id-${++n}`;

function txn(over: Partial<Transaction>): Transaction {
  const amount = over.amount ?? 90000;
  return {
    id: id(), user_id: 'u', deleted_at: null, kind: 'expense', amount, currency: 'INR', fx_rate: 1, amount_base: amount,
    account_id: null, to_account_id: null, to_amount: null, category_id: 'food', payee_id: null, payee: null, mode_id: null,
    occurred_at: '2026-11-03T06:00:00Z', note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
    recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
    dedupe_key: null, meta: {}, ...over,
  };
}
const share = (t: Transaction, person_id: string | null, amount: number): Share => ({ id: id(), user_id: 'u', deleted_at: null, transaction_id: t.id, person_id, amount });
const settle = (from: string | null, to: string | null, amount: number, kind: Settlement['kind'] = 'settle'): Settlement => ({
  id: id(), user_id: 'u', deleted_at: null, kind, from_person_id: from, to_person_id: to, amount, currency: 'INR', account_id: null,
  mode_id: null, group_id: null, occurred_at: '2026-11-03T06:00:00Z', due_on: null, note: null,
});

describe('person balances', () => {
  it('splits I paid are owed to me; splits a friend paid I owe', () => {
    const dinner = txn({ amount: 90000, my_share: 30000 });
    const cab = txn({ amount: 60000, my_share: 20000, paid_by_person_id: 'asha' });
    const shares = [share(dinner, null, 30000), share(dinner, 'rahul', 30000), share(dinner, 'asha', 30000), share(cab, 'rahul', 20000)];
    const b = personBalances([dinner, cab], shares, []);
    expect(b.get('rahul')).toBe(30000); // the cab share is between Rahul and Asha
    expect(b.get('asha')).toBe(30000 - 20000);
    expect(owedTotals(b)).toEqual({ owedToMe: 40000, iOwe: 0 });
  });

  it('settlements and IOUs move by direction', () => {
    const b = personBalances([], [], [settle('rahul', null, 30000), settle(null, 'dev', 5000, 'lend'), settle('meera', null, 2000, 'borrow'), settle('rahul', 'asha', 999)]);
    expect(b.get('rahul')).toBe(-30000);
    expect(b.get('dev')).toBe(5000);
    expect(b.get('meera')).toBe(-2000);
    expect(b.has('asha')).toBe(false);
  });

  it('ignores deleted rows and converts foreign shares at the transaction rate', () => {
    const t = txn({ currency: 'USD', amount: 3000, fx_rate: 83, amount_base: 249000 });
    const gone = txn({ deleted_at: '2026-11-03T07:00:00Z' });
    const b = personBalances([t, gone], [share(t, 'kabir', 1000), share(gone, 'kabir', 30000)], []);
    expect(b.get('kabir')).toBe(83000);
  });
});
