import { describe, expect, it } from 'vitest';
import type { Transaction, TransactionLine } from '@core/types.ts';
import {
  buildIndex, dateRange, getToken, groupByDay, isEmptyQuery, parseMajor, parseQuery, runQuery, searchTransactions, setToken, tokenize, totalsOf,
  type SearchCtx,
} from '@core/search.ts';

const TODAY = '2026-11-05';
let n = 0;
const txn = (over: Partial<Transaction>): Transaction => ({
  id: `t${++n}`, user_id: 'u', deleted_at: null, kind: 'expense', amount: 10000, currency: 'INR', fx_rate: 1, amount_base: 10000,
  account_id: 'hdfc', to_account_id: null, to_amount: null, category_id: 'food', payee_id: null, payee: null, mode_id: 'upi',
  occurred_at: '2026-11-04T06:30:00Z', note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
  recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
  dedupe_key: null, meta: {}, ...over,
});

const ctx: SearchCtx = {
  timeZone: 'Asia/Kolkata',
  currency: 'INR',
  categories: new Map([
    ['food', { name: 'Food', parent_id: null, kind: 'expense' }],
    ['delivery', { name: 'Food delivery', parent_id: 'food', kind: 'expense' }],
    ['travel', { name: 'Travel', parent_id: null, kind: 'expense' }],
    ['salary', { name: 'Salary', parent_id: null, kind: 'income' }],
  ]),
  accounts: new Map([['hdfc', { name: 'HDFC Savings' }], ['cash', { name: 'Cash' }]]),
  modes: new Map([['upi', { name: 'UPI' }], ['cashm', { name: 'Cash' }]]),
  people: new Map([['rahul', { name: 'Rahul' }], ['zoë', { name: 'Zoë' }]]),
  sharePeople: new Map(),
  withReceipt: new Set(),
};

const run = (txns: Transaction[], q: string, c: SearchCtx = ctx) => searchTransactions(txns, q, c, TODAY).map((t) => t.id);

describe('tokenize and tokens', () => {
  it('keeps quoted phrases whole', () => {
    expect(tokenize('cat:"Food delivery" #trip "late night" x')).toEqual(['cat:"Food delivery"', '#trip', '"late night"', 'x']);
  });
  it('reads and replaces a token by its key', () => {
    expect(getToken('swiggy cat:food #trip', 'cat')).toBe('food');
    expect(getToken('swiggy #trip', 'tag')).toBe('trip');
    expect(setToken('swiggy cat:food', 'cat', 'Food delivery')).toBe('swiggy cat:"Food delivery"');
    expect(setToken('swiggy category:food', 'cat', null)).toBe('swiggy');
    expect(setToken('a', 'kind', 'income')).toBe('a kind:income');
  });
});

describe('parseMajor and dateRange', () => {
  it('parses plain, grouped and suffixed amounts exactly', () => {
    expect(parseMajor('500', 'INR')).toBe(50000);
    expect(parseMajor('1,200.50', 'INR')).toBe(120050);
    expect(parseMajor('5k', 'INR')).toBe(500000);
    expect(parseMajor('1.5l', 'INR')).toBe(15000000);
    expect(parseMajor('abc', 'INR')).toBeNull();
  });
  it('resolves relative and partial dates', () => {
    expect(dateRange('today', TODAY)).toEqual([TODAY, TODAY]);
    expect(dateRange('yesterday', TODAY)).toEqual(['2026-11-04', '2026-11-04']);
    expect(dateRange('2026-02', TODAY)).toEqual(['2026-02-01', '2026-02-28']);
    expect(dateRange('2026', TODAY)).toEqual(['2026-01-01', '2026-12-31']);
    expect(dateRange('2026-13', TODAY)).toBeNull();
  });
  it('an empty query matches everything', () => {
    expect(isEmptyQuery(parseQuery('  ', { currency: 'INR', today: TODAY }))).toBe(true);
    const all = [txn({}), txn({})];
    expect(run(all, '')).toHaveLength(2);
  });
});

describe('words', () => {
  const swiggy = txn({ payee: 'Swiggy', note: 'Late night coding', category_id: 'delivery', tags: ['hostel'] });
  const metro = txn({ payee: 'Namma Metro', category_id: 'travel', mode_id: 'cashm', account_id: 'cash' });
  const all = [swiggy, metro];

  it('matches payee, note, tag, category, parent category, account and mode', () => {
    expect(run(all, 'swiggy')).toEqual([swiggy.id]);
    expect(run(all, 'coding')).toEqual([swiggy.id]);
    expect(run(all, 'hostel')).toEqual([swiggy.id]);
    expect(run(all, 'delivery')).toEqual([swiggy.id]);
    expect(run(all, 'food')).toEqual([swiggy.id]); // via the parent category
    expect(run(all, 'hdfc')).toEqual([swiggy.id]);
    expect(run(all, 'upi')).toEqual([swiggy.id]);
  });
  it('is case and accent insensitive', () => {
    expect(run([txn({ payee: 'Café Coffee Day' })], 'CAFE')).toHaveLength(1);
    expect(run([txn({ payee: 'cafe' })], 'café')).toHaveLength(1);
  });
  it('needs every word (AND), supports phrases and exclusion', () => {
    expect(run(all, 'swiggy night')).toEqual([swiggy.id]);
    expect(run(all, 'swiggy metro')).toEqual([]);
    expect(run(all, '"late night"')).toEqual([swiggy.id]);
    expect(run(all, '-swiggy')).toEqual([metro.id]);
  });
});

describe('amounts', () => {
  const a = txn({ amount: 20000, amount_base: 20000, payee: 'A' });
  const b = txn({ amount: 60000, amount_base: 60000, payee: 'B' });
  const c = txn({ amount: 150000, amount_base: 150000, payee: 'C' });
  const all = [a, b, c];
  it('compares in rupees', () => {
    expect(run(all, '>500')).toEqual([b.id, c.id]);
    expect(run(all, '>=600')).toEqual([b.id, c.id]);
    expect(run(all, '<600')).toEqual([a.id]);
    expect(run(all, '<=600')).toEqual([a.id, b.id]);
    expect(run(all, '>1k')).toEqual([c.id]);
    expect(run(all, '=200')).toEqual([a.id]);
    expect(run(all, '500-1000')).toEqual([b.id]);
    expect(run(all, 'min:500 max:1000')).toEqual([b.id]);
  });
  it('a bare number is the amount or text containing it', () => {
    expect(run(all, '200')).toEqual([a.id]);
    const noted = txn({ amount: 99900, amount_base: 99900, note: 'Room 200' });
    expect(run([...all, noted], '200').sort()).toEqual([a.id, noted.id].sort());
  });
  it('uses the base amount for other currencies, and magnitude for adjustments', () => {
    const usd = txn({ currency: 'USD', amount: 1000, amount_base: 83000 });
    expect(run([usd], '>500')).toHaveLength(1);
    expect(run([usd], '=10')).toHaveLength(1); // the amount as typed in USD
    const adj = txn({ kind: 'adjustment', amount: -70000, amount_base: -70000 });
    expect(run([adj], '>600')).toHaveLength(1);
  });
});

describe('#tags and @people', () => {
  const trip = txn({ tags: ['Goa-Trip', 'friends'], payee: 'Beach shack' });
  const shared = txn({ payee: 'Dinner' });
  const paid = txn({ payee: 'Cab', paid_by_person_id: 'zoë' });
  const c2: SearchCtx = { ...ctx, sharePeople: new Map([[shared.id, ['rahul']]]) };
  it('matches a tag by prefix, ignoring case', () => {
    expect(run([trip, shared], '#goa', c2)).toEqual([trip.id]);
    expect(run([trip, shared], '#FRIENDS', c2)).toEqual([trip.id]);
    expect(run([trip, shared], '-#goa', c2)).toEqual([shared.id]);
  });
  it('matches people on the split or who paid, accents ignored', () => {
    expect(run([trip, shared, paid], '@rahul', c2)).toEqual([shared.id]);
    expect(run([trip, shared, paid], '@zoe', c2)).toEqual([paid.id]);
  });
  it('combines operators', () => {
    const t = txn({ tags: ['trip'], amount: 90000, amount_base: 90000, payee: 'Hotel' });
    const t2 = txn({ tags: ['trip'], amount: 10000, amount_base: 10000, payee: 'Chai' });
    expect(run([t, t2], '>500 #trip upi')).toEqual([t.id]);
  });
});

describe('fields, flags and dates', () => {
  const rows = [
    txn({ category_id: 'delivery', source: 'sms', needs_review: true, payee: 'Zomato', occurred_at: '2026-11-04T10:00:00Z' }),
    txn({ category_id: 'salary', kind: 'income', payee: 'Allowance', occurred_at: '2026-11-01T05:00:00Z' }),
    txn({ category_id: 'food', kind: 'income', payee: 'Refund', occurred_at: '2026-10-20T05:00:00Z' }),
    txn({ category_id: null, status: 'pending', payee: 'Mystery', occurred_at: '2026-10-02T05:00:00Z', my_share: 5000, exclude_from_budget: true }),
    txn({ kind: 'transfer', category_id: null, account_id: 'hdfc', to_account_id: 'cash', payee: null, occurred_at: '2026-10-02T06:00:00Z' }),
  ];
  const ids = (q: string) => run(rows, q).map((id) => rows.findIndex((r) => r.id === id));

  it('cat: matches a category or its parent', () => {
    expect(ids('cat:food')).toEqual([0, 2]);
    expect(ids('cat:"food delivery"')).toEqual([0]);
    expect(ids('category:salary')).toEqual([1]);
  });
  it('acct matches either side of a transfer', () => {
    expect(ids('acct:cash')).toEqual([4]);
  });
  it('is: and has:', () => {
    expect(ids('is:review')).toEqual([0]);
    expect(ids('is:income')).toEqual([1, 2]);
    expect(ids('is:refund')).toEqual([2]);
    expect(ids('is:pending')).toEqual([3]);
    expect(ids('is:split')).toEqual([3]);
    expect(ids('is:excluded')).toEqual([3]);
    expect(ids('is:uncategorised')).toEqual([3]);
    expect(ids('kind:transfer')).toEqual([4]);
    expect(ids('source:sms')).toEqual([0]);
    expect(ids('has:receipt')).toEqual([]);
    expect(run(rows, 'has:receipt', { ...ctx, withReceipt: new Set([rows[1].id]) })).toEqual([rows[1].id]);
  });
  it('dates use the local day (Asia/Kolkata)', () => {
    expect(ids('date:2026-11')).toEqual([0, 1]);
    expect(ids('date:yesterday')).toEqual([0]);
    expect(ids('after:2026-10-20 before:2026-11-04')).toEqual([1, 2]); // after inclusive, before exclusive
    expect(ids('before:2026-10-03')).toEqual([3, 4]);
    // 2026-11-04 20:00 UTC is already 5 Nov in India.
    const late = txn({ occurred_at: '2026-11-04T20:00:00Z' });
    expect(run([late], 'date:today')).toEqual([late.id]);
  });
  it('an unknown operator is searched as a word', () => {
    expect(run(rows, 'foo:bar')).toEqual([]);
  });
});

describe('index reuse', () => {
  it('runs many queries over one index', () => {
    const rows = [txn({ payee: 'Alpha' }), txn({ payee: 'Beta' })];
    const index = buildIndex(rows, ctx);
    const env = { currency: 'INR', today: TODAY };
    expect(runQuery(index, parseQuery('alpha', env), ctx)).toHaveLength(1);
    expect(runQuery(index, parseQuery('beta', env), ctx)).toHaveLength(1);
  });
});

describe('groupByDay', () => {
  const isExp = (id: string | null) => id === 'food' || id === 'delivery' || id === 'travel';
  const noLines = new Map<string, TransactionLine[]>();
  const dateOf = (t: Transaction) => (t.occurred_at < '2026-11-04T18:30:00Z' ? '2026-11-04' : '2026-11-05');

  it('sums my share, nets refunds, and ignores transfers and excluded rows', () => {
    const rows = [
      txn({ occurred_at: '2026-11-05T01:00:00Z', amount: 90000, amount_base: 90000, my_share: 30000 }), // split dinner: 300
      txn({ occurred_at: '2026-11-04T10:30:00Z', amount: 5000, amount_base: 5000 }),
      txn({ occurred_at: '2026-11-04T09:30:00Z', kind: 'transfer', amount: 999900, amount_base: 999900, category_id: null }),
      txn({ occurred_at: '2026-11-04T09:00:00Z', amount: 20000, amount_base: 20000 }),
      txn({ occurred_at: '2026-11-04T08:00:00Z', kind: 'income', category_id: 'food', amount: 4000, amount_base: 4000 }), // refund
      txn({ occurred_at: '2026-11-04T07:00:00Z', kind: 'income', category_id: 'salary', amount: 1500000, amount_base: 1500000 }),
      txn({ occurred_at: '2026-11-04T06:00:00Z', amount: 77700, amount_base: 77700, exclude_from_budget: true }),
    ];
    const groups = groupByDay(rows, dateOf, noLines, isExp);
    expect(groups.map((g) => g.date)).toEqual(['2026-11-05', '2026-11-04']);
    expect(groups[0]).toMatchObject({ spent: 30000, income: 0 });
    // 50 + 200 - 40 refund = 210; the transfer and the excluded row are not counted.
    expect(groups[1]).toMatchObject({ spent: 5000 + 20000 - 4000, income: 1500000 });
    expect(groups[1].txns).toHaveLength(6);
    expect(totalsOf(groups)).toEqual({ count: 7, spent: 30000 + 21000, income: 1500000 });
  });

  it('splits an expense across its category lines', () => {
    const t = txn({ amount: 10000, amount_base: 10000 });
    const lines = new Map<string, TransactionLine[]>([[t.id, [
      { id: 'l1', user_id: 'u', deleted_at: null, transaction_id: t.id, category_id: 'food', amount: 7000, note: null, position: 0 },
      { id: 'l2', user_id: 'u', deleted_at: null, transaction_id: t.id, category_id: 'travel', amount: 3000, note: null, position: 1 },
    ]]]);
    expect(groupByDay([t], () => '2026-11-04', lines, isExp)[0].spent).toBe(10000);
  });
});
