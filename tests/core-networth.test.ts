import { describe, expect, it } from 'vitest';
import type { Account, NetWorthSnapshot, Settlement, Transaction } from '@core/types.ts';
import { accountBalances } from '@core/ledger.ts';
import {
  accountEntries,
  balanceSeries,
  changeOver,
  netWorth,
  networthSeries,
  owedOn,
  ratesFromTransactions,
  transferFx,
} from '@core/networth.ts';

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
    dedupe_key: null, meta: {}, ...over,
  };
}

const bal = (accounts: Account[], txns: Transaction[] = [], settlements: Settlement[] = []) => accountBalances(accounts, txns, settlements, TZ, 'INR');

describe('netWorth', () => {
  it('assets minus what is owed, with a breakdown by type', () => {
    const bank = account({ type: 'bank', opening_balance: 5_000_000 });
    const cash = account({ type: 'cash', opening_balance: 120_000 });
    const card = account({ type: 'credit_card', opening_balance: -1_240_000 });
    const loan = account({ type: 'loan', opening_balance: -20_000_000 });
    const nw = netWorth([bank, cash, card, loan], bal([bank, cash, card, loan]), {}, 'INR');
    expect(nw.assets).toBe(5_120_000);
    expect(nw.liabilities).toBe(21_240_000);
    expect(nw.net).toBe(5_120_000 - 21_240_000);
    expect(nw.byType).toEqual({ bank: 5_000_000, cash: 120_000, credit_card: -1_240_000, loan: -20_000_000 });
    expect(nw.assets - nw.liabilities).toBe(nw.net);
    expect(nw.net).toBe([...nw.byAccount.values()].reduce((s, v) => s + v, 0));
  });

  it('follows the sign: an overdrawn bank is owed, an overpaid card is an asset', () => {
    const bank = account({ opening_balance: -50_000 });
    const card = account({ type: 'credit_card', opening_balance: 30_000 });
    const nw = netWorth([bank, card], bal([bank, card]), {}, 'INR');
    expect(nw.assets).toBe(30_000);
    expect(nw.liabilities).toBe(50_000);
    expect(owedOn(-50_000)).toBe(50_000);
    expect(owedOn(30_000)).toBe(0);
  });

  it('leaves out archived, deleted and switched-off accounts', () => {
    const keep = account({ opening_balance: 100_000 });
    const archived = account({ opening_balance: 900_000, archived: true });
    const gone = account({ opening_balance: 900_000, deleted_at: '2026-11-02T00:00:00Z' });
    const off = account({ opening_balance: 900_000, include_in_net_worth: false });
    const all = [keep, archived, gone, off];
    const nw = netWorth(all, bal(all), {}, 'INR');
    expect(nw.net).toBe(100_000);
    expect([...nw.byAccount.keys()]).toEqual([keep.id]);
  });

  it('converts other currencies with a rate and never guesses without one', () => {
    const inr = account({ opening_balance: 1_000_000 });
    const usd = account({ currency: 'USD', opening_balance: 25_000 }); // $250.00
    const eur = account({ currency: 'EUR', opening_balance: 10_000 });
    const all = [inr, usd, eur];
    const nw = netWorth(all, bal(all), { USD: 83.2 }, 'INR');
    expect(nw.assets).toBe(1_000_000 + 2_080_000); // 250 × 83.2 = ₹20,800
    expect(nw.unconverted).toEqual([eur.id]);
    expect(nw.byAccount.has(eur.id)).toBe(false);
  });

  it('is zero with no accounts', () => {
    expect(netWorth([], new Map(), {}, 'INR')).toMatchObject({ assets: 0, liabilities: 0, net: 0, byType: {} });
  });
});

describe('rates and transfers', () => {
  it('takes the newest transaction rate per foreign currency', () => {
    const rates = ratesFromTransactions(
      [
        txn({ currency: 'USD', fx_rate: 82, occurred_at: '2026-10-01T00:00:00Z' }),
        txn({ currency: 'USD', fx_rate: 83.5, occurred_at: '2026-11-01T00:00:00Z' }),
        txn({ currency: 'USD', fx_rate: 90, occurred_at: '2026-11-02T00:00:00Z', deleted_at: '2026-11-02T01:00:00Z' }),
        txn({ currency: 'INR', fx_rate: 1 }),
      ],
      'INR',
    );
    expect(rates).toEqual({ USD: 83.5 });
  });

  it('base-currency transfers are exact; cross-currency transfers imply the rate', () => {
    expect(transferFx({ amount: 500_000, from: 'INR', toAmount: null, to: 'INR', base: 'INR' })).toEqual({ fx_rate: 1, amount_base: 500_000 });
    // ₹8,320 into a USD account as $100
    expect(transferFx({ amount: 832_000, from: 'INR', toAmount: 10_000, to: 'USD', base: 'INR' })).toEqual({ fx_rate: 1, amount_base: 832_000 });
    // $100 out of USD, ₹8,300 arrives: rate 83
    const fx = transferFx({ amount: 10_000, from: 'USD', toAmount: 830_000, to: 'INR', base: 'INR' });
    expect(fx.amount_base).toBe(830_000);
    expect(fx.fx_rate).toBeCloseTo(83, 6);
  });
});

describe('net worth history', () => {
  const snap = (day: string, assets: number, liabilities: number): NetWorthSnapshot => ({
    id: id(), user_id: 'u', deleted_at: null, day, assets, liabilities, by_account: {},
  });

  it('joins snapshots and the live point, oldest first, today replacing a same-day snapshot', () => {
    const series = networthSeries(
      [snap('2026-11-03', 900, 100), snap('2026-10-27', 800, 100), snap('2026-11-07', 1, 1)],
      { day: '2026-11-07', assets: 1000, liabilities: 100, net: 900 },
    );
    expect(series.map((p) => p.day)).toEqual(['2026-10-27', '2026-11-03', '2026-11-07']);
    expect(series[2].net).toBe(900);
    expect(series[0].net).toBe(700);
  });

  it('measures change from the newest point at least that old, else the oldest', () => {
    const series = networthSeries(
      [snap('2026-10-01', 1000, 0), snap('2026-10-20', 1500, 0), snap('2026-11-05', 1800, 0)],
      { day: '2026-11-07', assets: 2000, liabilities: 0, net: 2000 },
    );
    expect(changeOver(series, 30)).toEqual({ since: '2026-10-01', change: 1000 });
    expect(changeOver(series, 7)).toEqual({ since: '2026-10-20', change: 500 });
    expect(changeOver(series, 400)).toEqual({ since: '2026-10-01', change: 1000 });
    expect(changeOver(series.slice(-1), 30)).toBeNull();
  });
});

describe('accountEntries', () => {
  it('ends exactly on the ledger balance, with transfers, settlements and rows before opening ignored', () => {
    const a = account({ opening_balance: 1_000_000, opening_date: '2026-11-01' });
    const b = account({ opening_balance: 0, opening_date: '2026-11-01' });
    const txns = [
      txn({ account_id: a.id, amount: 25_050, occurred_at: '2026-11-02T04:00:00Z' }),
      txn({ account_id: a.id, kind: 'income', amount: 500_000, occurred_at: '2026-11-03T04:00:00Z', category_id: 'salary' }),
      txn({ account_id: a.id, to_account_id: b.id, kind: 'transfer', amount: 100_000, category_id: null, occurred_at: '2026-11-04T04:00:00Z' }),
      txn({ account_id: b.id, to_account_id: a.id, kind: 'transfer', amount: 30_000, category_id: null, occurred_at: '2026-11-05T04:00:00Z' }),
      txn({ account_id: a.id, kind: 'adjustment', amount: -1_999, category_id: null, occurred_at: '2026-11-05T05:00:00Z' }),
      txn({ account_id: a.id, amount: 999_999, occurred_at: '2026-10-15T04:00:00Z' }), // before opening
      txn({ account_id: a.id, amount: 77_700, deleted_at: '2026-11-05T09:00:00Z' }),
    ];
    const settlements: Settlement[] = [
      { id: id(), user_id: 'u', deleted_at: null, kind: 'settle', from_person_id: 'p1', to_person_id: null, amount: 12_000, currency: 'INR', account_id: a.id, mode_id: null, group_id: null, occurred_at: '2026-11-06T04:00:00Z', due_on: null, note: null },
    ];
    const entries = accountEntries(a, txns, settlements, TZ, 'INR');
    const expected = bal([a, b], txns, settlements).get(a.id)!;
    expect(entries[0].balanceAfter).toBe(expected);
    expect(expected).toBe(1_000_000 - 25_050 + 500_000 - 100_000 + 30_000 - 1_999 + 12_000);
    // newest first, opening last, running balance consistent
    expect(entries.at(-1)).toMatchObject({ type: 'opening', balanceAfter: 1_000_000 });
    for (let i = 0; i < entries.length - 1; i++) expect(entries[i].balanceAfter - entries[i].delta).toBe(entries[i + 1].balanceAfter);
    expect(entries.filter((e) => e.type === 'txn')).toHaveLength(5);
    const dest = accountEntries(b, txns, [], TZ, 'INR');
    expect(dest[0].balanceAfter).toBe(bal([a, b], txns).get(b.id));
  });

  it('closing balance per day for a chart', () => {
    const a = account({ opening_balance: 10_000 });
    const txns = [
      txn({ account_id: a.id, amount: 1_000, occurred_at: '2026-11-02T04:00:00Z' }),
      txn({ account_id: a.id, amount: 500, occurred_at: '2026-11-02T10:00:00Z' }),
      txn({ account_id: a.id, kind: 'income', amount: 3_000, occurred_at: '2026-11-04T04:00:00Z' }),
    ];
    expect(balanceSeries(accountEntries(a, txns, [], TZ, 'INR'))).toEqual([
      { date: '2026-11-01', balance: 10_000 },
      { date: '2026-11-02', balance: 8_500 },
      { date: '2026-11-04', balance: 11_500 },
    ]);
  });

  it('a foreign-currency transfer lands its own amount on the receiving account', () => {
    const inr = account({ opening_balance: 2_000_000 });
    const usd = account({ currency: 'USD', opening_balance: 0 });
    const t = txn({ kind: 'transfer', account_id: inr.id, to_account_id: usd.id, amount: 832_000, to_amount: 10_000, category_id: null });
    expect(bal([inr, usd], [t]).get(usd.id)).toBe(10_000);
    expect(accountEntries(usd, [t], [], TZ, 'INR')[0].balanceAfter).toBe(10_000);
    expect(accountEntries(inr, [t], [], TZ, 'INR')[0].balanceAfter).toBe(2_000_000 - 832_000);
  });
});
