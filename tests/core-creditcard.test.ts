import { describe, expect, it } from 'vitest';
import type { Account, Transaction } from '@core/types.ts';
import { accountBalances } from '@core/ledger.ts';
import { cardCycle, cycleOf, dueAfter } from '@core/creditcard.ts';

const TZ = 'Asia/Kolkata';
let n = 0;
const id = () => `id-${++n}`;

function card(over: Partial<Account> = {}): Account {
  return {
    id: id(), user_id: 'u', deleted_at: null, name: 'ICICI Amazon Pay', type: 'credit_card', currency: 'INR', opening_balance: 0,
    opening_date: '2026-01-01', credit_limit: 5_000_000, statement_day: 18, due_day: 5, institution: null, last4: null,
    color: 'indigo', icon: 'credit-card', default_mode_id: null, include_in_net_worth: true, archived: false, position: 0, note: null,
    ...over,
  };
}

function txn(over: Partial<Transaction> = {}): Transaction {
  const amount = over.amount ?? 10000;
  return {
    id: id(), user_id: 'u', deleted_at: null, kind: 'expense', amount, currency: 'INR', fx_rate: 1, amount_base: amount,
    account_id: null, to_account_id: null, to_amount: null, category_id: 'shopping', payee_id: null, payee: null, mode_id: null,
    occurred_at: '2026-11-03T06:00:00Z', note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
    recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
    dedupe_key: null, meta: {}, ...over,
  };
}

describe('cycleOf', () => {
  it('the cycle runs from the day after one statement to the next, end inclusive', () => {
    expect(cycleOf(18, '2026-11-07')).toEqual({ start: '2026-10-19', end: '2026-11-18', prevEnd: '2026-10-18' });
    expect(cycleOf(18, '2026-11-18')).toEqual({ start: '2026-10-19', end: '2026-11-18', prevEnd: '2026-10-18' });
    expect(cycleOf(18, '2026-11-19')).toEqual({ start: '2026-11-19', end: '2026-12-18', prevEnd: '2026-11-18' });
  });

  it('crosses the year and handles short months', () => {
    expect(cycleOf(18, '2026-12-30')).toEqual({ start: '2026-12-19', end: '2027-01-18', prevEnd: '2026-12-18' });
    expect(cycleOf(18, '2027-01-02')).toEqual({ start: '2026-12-19', end: '2027-01-18', prevEnd: '2026-12-18' });
    // statement on the 31st: February's statement is the 28th
    expect(cycleOf(31, '2027-02-10')).toEqual({ start: '2027-02-01', end: '2027-02-28', prevEnd: '2027-01-31' });
    expect(cycleOf(31, '2028-02-10').end).toBe('2028-02-29');
    expect(cycleOf(30, '2027-03-10')).toEqual({ start: '2027-03-01', end: '2027-03-30', prevEnd: '2027-02-28' });
  });

  it('no statement day means the calendar month', () => {
    expect(cycleOf(null, '2026-11-07')).toEqual({ start: '2026-11-01', end: '2026-11-30', prevEnd: '2026-10-31' });
  });
});

describe('dueAfter', () => {
  it('is the first due day after the statement, clamped to short months', () => {
    expect(dueAfter('2026-10-18', 5)).toBe('2026-11-05');
    expect(dueAfter('2026-12-18', 5)).toBe('2027-01-05');
    expect(dueAfter('2026-11-05', 25)).toBe('2026-11-25');
    expect(dueAfter('2027-01-31', 31)).toBe('2027-02-28');
    expect(dueAfter('2026-11-18', 18)).toBe('2026-12-18'); // same day as the statement is next month
    expect(dueAfter('2027-01-18', 30)).toBe('2027-01-30');
  });
});

describe('cardCycle', () => {
  // Statement 18, due 5. Today is 7 Nov: last statement closed 18 Oct, due 5 Nov (passed), cycle 19 Oct – 18 Nov.
  const today = '2026-11-07';

  it('statement balance, due amount, cycle spend and utilisation', () => {
    const c = card({ opening_balance: 0, opening_date: '2026-09-01' });
    const txns = [
      txn({ account_id: c.id, amount: 400_000, occurred_at: '2026-10-10T06:00:00Z' }), // on the Oct statement
      txn({ account_id: c.id, amount: 100_000, occurred_at: '2026-10-18T10:00:00Z' }), // statement day counts
      txn({ account_id: c.id, amount: 70_000, occurred_at: '2026-10-19T06:00:00Z' }), // current cycle
      txn({ account_id: c.id, amount: 30_000, occurred_at: '2026-11-03T06:00:00Z' }),
      txn({ account_id: c.id, kind: 'income', amount: 5_000, occurred_at: '2026-11-04T06:00:00Z', category_id: 'shopping' }), // refund
    ];
    const r = cardCycle(c, txns, today, TZ);
    expect(r.cycleStart).toBe('2026-10-19');
    expect(r.cycleEnd).toBe('2026-11-18');
    expect(r.spent).toBe(70_000 + 30_000 - 5_000);
    expect(r.statementDate).toBe('2026-10-18');
    expect(r.statementBalance).toBe(500_000);
    expect(r.owed).toBe(500_000 + 95_000);
    expect(r.dueAmount).toBe(500_000 - 5_000); // a refund since the statement comes off the bill
    expect(r.dueDate).toBe('2026-11-05');
    expect(r.daysToDue).toBe(-2);
    expect(r.overdue).toBe(true);
    expect(r.utilisation).toBeCloseTo(595_000 / 5_000_000, 10);
    expect(r.available).toBe(5_000_000 - 595_000);
    // owed agrees with the ledger
    expect(-accountBalances([c], txns, [], TZ, 'INR').get(c.id)!).toBe(r.owed);
  });

  it('paying the card (a transfer in) settles the due amount', () => {
    const bank = card({ type: 'bank', credit_limit: null });
    const c = card({ opening_balance: -300_000, opening_date: '2026-09-01' });
    const pay = txn({ kind: 'transfer', account_id: bank.id, to_account_id: c.id, amount: 300_000, category_id: null, occurred_at: '2026-11-04T06:00:00Z' });
    const r = cardCycle(c, [pay], today, TZ);
    expect(r.statementBalance).toBe(300_000);
    expect(r.dueAmount).toBe(0);
    expect(r.overdue).toBe(false);
    // nothing unpaid: the next due date is for the cycle in progress
    expect(r.dueDate).toBe('2026-12-05');
    expect(r.daysToDue).toBe(28);
  });

  it('a part payment leaves the rest due, and new spending is not part of it', () => {
    const bank = card({ type: 'bank', credit_limit: null });
    const c = card({ opening_balance: -1_000_000, opening_date: '2026-09-01' });
    const txns = [
      txn({ kind: 'transfer', account_id: bank.id, to_account_id: c.id, amount: 400_000, category_id: null, occurred_at: '2026-10-25T06:00:00Z' }),
      txn({ account_id: c.id, amount: 100_000, occurred_at: '2026-11-01T06:00:00Z' }),
    ];
    const r = cardCycle(c, txns, '2026-10-30', TZ);
    expect(r.dueAmount).toBe(600_000);
    expect(r.owed).toBe(600_000);
    const later = cardCycle(c, txns, today, TZ);
    expect(later.statementBalance).toBe(1_000_000); // the payment came after the 18 Oct statement
    expect(later.dueAmount).toBe(600_000); // new spending is on the next statement
    expect(later.owed).toBe(700_000);
  });

  it('a new card entered with a balance owed treats it as the bill', () => {
    const c = card({ opening_balance: -1_240_000, opening_date: '2026-11-05' });
    const r = cardCycle(c, [], today, TZ);
    expect(r.statementBalance).toBe(1_240_000);
    expect(r.dueAmount).toBe(1_240_000);
  });

  it('zero or missing limit gives no utilisation; no due day gives no due date', () => {
    const zero = cardCycle(card({ credit_limit: 0, due_day: null }), [], today, TZ);
    expect(zero.utilisation).toBeNull();
    expect(zero.dueDate).toBeNull();
    expect(zero.daysToDue).toBeNull();
    const none = cardCycle(card({ credit_limit: null }), [], today, TZ);
    expect(none.utilisation).toBeNull();
    expect(none.available).toBeNull();
  });

  it('over the limit is more than 100%', () => {
    const c = card({ opening_balance: -6_000_000, credit_limit: 5_000_000, opening_date: '2026-09-01' });
    expect(cardCycle(c, [], today, TZ).utilisation).toBeCloseTo(1.2, 10);
  });

  it('ignores deleted rows and rows before the opening date', () => {
    const c = card({ opening_date: '2026-10-25' });
    const r = cardCycle(
      c,
      [
        txn({ account_id: c.id, amount: 900_000, occurred_at: '2026-10-20T06:00:00Z' }),
        txn({ account_id: c.id, amount: 800_000, occurred_at: '2026-11-02T06:00:00Z', deleted_at: '2026-11-03T00:00:00Z' }),
        txn({ account_id: c.id, amount: 10_000, occurred_at: '2026-11-02T06:00:00Z' }),
      ],
      today,
      TZ,
    );
    expect(r.spent).toBe(10_000);
    expect(r.owed).toBe(10_000);
  });
});
