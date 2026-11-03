import { describe, expect, it } from 'vitest';
import type { Account, Settlement, Transaction, TransactionLine } from '@core/types.ts';
import { accountBalances, incomeOf, myShareBase, spendParts } from '@core/ledger.ts';

const TZ = 'Asia/Kolkata';
let n = 0;
const id = () => `id-${++n}`;

function account(over: Partial<Account> = {}): Account {
  return {
    id: id(), user_id: 'u', deleted_at: null, name: 'Bank', type: 'bank', currency: 'INR', opening_balance: 0,
    opening_date: '2026-11-01', credit_limit: null, statement_day: null, due_day: null, institution: null, last4: null,
    color: 'blue', icon: 'bank', default_mode_id: null, include_in_net_worth: true, archived: false, position: 0, note: null,
    ...over,
  };
}

function txn(over: Partial<Transaction> = {}): Transaction {
  const amount = over.amount ?? 10000;
  return {
    id: id(), user_id: 'u', deleted_at: null, kind: 'expense', amount, currency: 'INR', fx_rate: 1, amount_base: amount,
    account_id: null, to_account_id: null, to_amount: null, category_id: 'food', payee_id: null, payee: null, mode_id: null,
    occurred_at: '2026-11-03T06:00:00Z', note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
    recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
    dedupe_key: null, meta: {},
    ...over,
  };
}

function settlement(over: Partial<Settlement>): Settlement {
  return {
    id: id(), user_id: 'u', deleted_at: null, kind: 'settle', from_person_id: null, to_person_id: null, amount: 1000,
    currency: 'INR', account_id: null, mode_id: null, group_id: null, occurred_at: '2026-11-03T06:00:00Z', due_on: null, note: null,
    ...over,
  };
}

const expenseCats = new Set(['food', 'travel']);
const isExp = (c: string | null) => !!c && expenseCats.has(c);

describe('account balances', () => {
  it('adds every movement on or after the opening date', () => {
    const bank = account({ opening_balance: 100000 });
    const card = account({ type: 'credit_card', opening_balance: -5000 });
    const list = [
      txn({ account_id: bank.id, amount: 24000 }), // −240
      txn({ account_id: bank.id, kind: 'income', amount: 500000, category_id: null }), // +5000
      txn({ account_id: bank.id, kind: 'transfer', to_account_id: card.id, amount: 5000 }), // pay card
      txn({ account_id: card.id, amount: 30000 }), // −300 on card
      txn({ account_id: bank.id, kind: 'adjustment', amount: -100 }), // bank said ₹1 less
      txn({ account_id: bank.id, amount: 99999, occurred_at: '2026-10-31T06:00:00Z' }), // before opening: ignored
      txn({ account_id: bank.id, amount: 77777, deleted_at: '2026-11-03T07:00:00Z' }), // deleted: ignored
    ];
    const settles = [
      settlement({ account_id: bank.id, from_person_id: null, to_person_id: 'p1', amount: 2000 }), // I paid Rahul
      settlement({ account_id: bank.id, from_person_id: 'p2', to_person_id: null, amount: 3000 }), // Asha paid me
    ];
    const b = accountBalances([bank, card], list, settles, TZ, 'INR');
    expect(b.get(bank.id)).toBe(100000 - 24000 + 500000 - 5000 - 100 - 2000 + 3000);
    expect(b.get(card.id)).toBe(-5000 + 5000 - 30000);
  });

  it('moves the full amount when I paid for others, nothing when they paid', () => {
    const bank = account();
    const iPaid = txn({ account_id: bank.id, amount: 90000, my_share: 30000 });
    const theyPaid = txn({ paid_by_person_id: 'p1', amount: 90000, my_share: 30000 });
    expect(accountBalances([bank], [iPaid, theyPaid], [], TZ, 'INR').get(bank.id)).toBe(-90000);
  });

  it('uses the base amount for a foreign-currency purchase on a rupee account', () => {
    const bank = account();
    const t = txn({ account_id: bank.id, currency: 'USD', amount: 1000, fx_rate: 83.25, amount_base: 83250 });
    expect(accountBalances([bank], [t], [], TZ, 'INR').get(bank.id)).toBe(-83250);
  });
});

describe('spending', () => {
  it('counts only my share', () => {
    const t = txn({ amount: 90000, my_share: 30000 });
    expect(myShareBase(t)).toBe(30000);
    expect(spendParts(t, undefined, isExp)).toEqual([{ category_id: 'food', amount: 30000 }]);
    const theyPaid = txn({ paid_by_person_id: 'p1', amount: 90000, my_share: 30000 });
    expect(spendParts(theyPaid, undefined, isExp)).toEqual([{ category_id: 'food', amount: 30000 }]);
  });

  it('scales my share into the base currency', () => {
    const t = txn({ currency: 'USD', amount: 3000, fx_rate: 83, amount_base: 249000, my_share: 1000 });
    expect(myShareBase(t)).toBe(83000);
  });

  it('splits across category lines exactly', () => {
    const t = txn({ amount: 1000, my_share: 500 });
    const lines: TransactionLine[] = [
      { id: 'l1', user_id: 'u', deleted_at: null, transaction_id: t.id, category_id: 'food', amount: 700, note: null, position: 0 },
      { id: 'l2', user_id: 'u', deleted_at: null, transaction_id: t.id, category_id: 'travel', amount: 300, note: null, position: 1 },
    ];
    expect(spendParts(t, lines, isExp)).toEqual([
      { category_id: 'food', amount: 350 },
      { category_id: 'travel', amount: 150 },
    ]);
  });

  it('treats income in an expense category as a refund', () => {
    const refund = txn({ kind: 'income', amount: 5000, category_id: 'food' });
    expect(spendParts(refund, undefined, isExp)).toEqual([{ category_id: 'food', amount: -5000 }]);
    expect(incomeOf(refund, isExp)).toBe(0);
    const salary = txn({ kind: 'income', amount: 5000, category_id: 'salary' });
    expect(spendParts(salary, undefined, isExp)).toEqual([]);
    expect(incomeOf(salary, isExp)).toBe(5000);
  });

  it('never counts transfers or adjustments', () => {
    expect(spendParts(txn({ kind: 'transfer', to_account_id: 'x' }), undefined, isExp)).toEqual([]);
    expect(spendParts(txn({ kind: 'adjustment', amount: -300 }), undefined, isExp)).toEqual([]);
  });
});
