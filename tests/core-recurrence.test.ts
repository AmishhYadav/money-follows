import { describe, expect, it } from 'vitest';
import type { Recurring } from '@core/types.ts';
import { periodOf } from '@core/dates.ts';
import {
  afterOccurrence,
  cadenceLabel,
  countsAsSpending,
  datesBetween,
  detectRecurring,
  firstDueFrom,
  monthlyCost,
  nextAfter,
  nextDates,
  obligationsIn,
  occurrence,
  paidAmountDrift,
  paidOccurrences,
  perLabel,
  postingFor,
  postsAs,
  priceChange,
  recurringDedupeKey,
  subscriptionTotals,
  upcoming,
  withNewAmount,
  yearlyCost,
  type DetectInput,
} from '@core/recurrence.ts';

function rule(o: Partial<Recurring> = {}): Recurring {
  return {
    id: o.id ?? 'r1',
    user_id: 'u',
    deleted_at: null,
    kind: 'bill',
    name: 'Rent',
    amount: 800_000,
    currency: 'INR',
    account_id: 'acc',
    to_account_id: null,
    category_id: 'cat',
    payee_id: null,
    mode_id: 'upi',
    freq: 'monthly',
    interval: 1,
    anchor_date: '2026-01-31',
    day_rule: 'same',
    next_due: '2026-01-31',
    ends_on: null,
    auto_post: false,
    remind_days: 1,
    trial_ends_on: null,
    status: 'active',
    loan_id: null,
    price_history: [],
    note: null,
    ...o,
  };
}

describe('occurrences', () => {
  it('lands a rule on the 31st on the last day of shorter months and returns to the 31st', () => {
    const r = rule({ anchor_date: '2026-01-31' });
    expect(nextDates(r, '2026-01-01', 6)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']);
  });

  it('handles leap years: the 31st and 29 Feb', () => {
    expect(nextDates(rule({ anchor_date: '2027-12-31' }), '2028-02-01', 2)).toEqual(['2028-02-29', '2028-03-31']);
    const yearly = rule({ freq: 'yearly', anchor_date: '2024-02-29' });
    expect(nextDates(yearly, '2024-01-01', 5)).toEqual(['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  });

  it('crosses the year end', () => {
    expect(nextDates(rule({ anchor_date: '2026-11-30' }), '2026-12-01', 3)).toEqual(['2026-12-30', '2027-01-30', '2027-02-28']);
    expect(nextDates(rule({ freq: 'weekly', anchor_date: '2026-12-28' }), '2026-12-29', 2)).toEqual(['2027-01-04', '2027-01-11']);
  });

  it('keeps the last day of the month with day_rule last', () => {
    const r = rule({ anchor_date: '2026-02-28', day_rule: 'last' });
    expect(nextDates(r, '2026-02-01', 4)).toEqual(['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(cadenceLabel(r)).toBe('Last day of every month');
  });

  it('steps weekly and daily intervals', () => {
    const fortnight = rule({ freq: 'weekly', interval: 2, anchor_date: '2026-11-02' });
    expect(nextDates(fortnight, '2026-11-03', 3)).toEqual(['2026-11-16', '2026-11-30', '2026-12-14']);
    const jio = rule({ freq: 'daily', interval: 28, anchor_date: '2026-10-01' });
    expect(nextDates(jio, '2026-10-02', 2)).toEqual(['2026-10-29', '2026-11-26']);
    expect(perLabel(jio)).toBe('/28 days');
    expect(cadenceLabel(fortnight)).toBe('Every 2 weeks');
  });

  it('steps monthly intervals from the anchor (quarterly)', () => {
    const q = rule({ interval: 3, anchor_date: '2026-01-31' });
    expect(occurrence(q, 1)).toBe('2026-04-30');
    expect(occurrence(q, 2)).toBe('2026-07-31');
    expect(nextDates(q, '2026-05-01', 2)).toEqual(['2026-07-31', '2026-10-31']);
  });

  it('stops at the end date', () => {
    const r = rule({ anchor_date: '2026-01-05', ends_on: '2026-03-05' });
    expect(nextDates(r, '2026-01-01', 10)).toEqual(['2026-01-05', '2026-02-05', '2026-03-05']);
    expect(nextAfter(r, '2026-03-05')).toBeNull();
    expect(datesBetween(r, '2026-02-01', '2026-12-31')).toEqual(['2026-02-05', '2026-03-05']);
  });

  it('finds far-future occurrences without walking every step', () => {
    const r = rule({ freq: 'daily', interval: 1, anchor_date: '2000-01-01' });
    expect(nextDates(r, '2026-11-07', 1)).toEqual(['2026-11-07']);
    expect(firstDueFrom(rule({ anchor_date: '2020-01-31' }), '2026-11-07')).toBe('2026-11-30');
  });
});

describe('paying and ending', () => {
  it('advances next_due to the next occurrence', () => {
    const r = rule({ anchor_date: '2026-01-31', next_due: '2026-01-31' });
    expect(afterOccurrence(r, '2026-01-31')).toEqual({ next_due: '2026-02-28' });
    expect(afterOccurrence({ ...r, next_due: '2026-02-28' }, '2026-02-28')).toEqual({ next_due: '2026-03-31' });
  });

  it('ends the rule after its last occurrence', () => {
    const r = rule({ anchor_date: '2026-01-05', ends_on: '2026-03-05', next_due: '2026-03-05' });
    expect(afterOccurrence(r, '2026-03-05')).toEqual({ next_due: '2026-03-06', status: 'cancelled' });
  });

  it('builds a complete transaction with the idempotency key', () => {
    const r = rule({ id: 'rent', name: 'PG rent' });
    const t = postingFor(r, '2026-11-09', { occurredAt: '2026-11-09T03:30:00.000Z', baseCurrency: 'INR', source: 'recurring' });
    expect(t).toMatchObject({ kind: 'expense', amount: 800_000, amount_base: 800_000, recurring_id: 'rent', source: 'recurring', category_id: 'cat', payee: 'PG rent' });
    expect(t.dedupe_key).toBe('recurring:rent:2026-11-09');
    expect(recurringDedupeKey('rent', '2026-11-09')).toBe(t.dedupe_key);
  });

  it('records SIPs and EMIs into an account as transfers, without one as expenses', () => {
    expect(postsAs(rule({ kind: 'sip', to_account_id: 'mf' }))).toBe('transfer');
    expect(postsAs(rule({ kind: 'emi', to_account_id: 'loan' }))).toBe('transfer');
    expect(postsAs(rule({ kind: 'emi' }))).toBe('expense');
    expect(postsAs(rule({ kind: 'income' }))).toBe('income');
    const t = postingFor(rule({ kind: 'sip', to_account_id: 'mf' }), '2026-11-02', { occurredAt: 'x', baseCurrency: 'INR', source: 'manual' });
    expect(t).toMatchObject({ kind: 'transfer', to_account_id: 'mf', category_id: null });
    expect(countsAsSpending(rule({ kind: 'sip', to_account_id: 'mf' }))).toBe(false);
  });

  it('refuses to post a foreign-currency rule without a rate instead of booking it 1:1', () => {
    const usd = rule({ currency: 'USD', amount: 1000 });
    const base = { occurredAt: 'x', baseCurrency: 'INR', source: 'recurring' as const };
    expect(() => postingFor(usd, '2026-11-02', base)).toThrow(RangeError);
    expect(() => postingFor(usd, '2026-11-02', { ...base, fxRate: NaN })).toThrow(RangeError);
    expect(() => postingFor(usd, '2026-11-02', { ...base, fxRate: 0 })).toThrow(RangeError);
  });

  it('converts a foreign-currency rule at the given rate', () => {
    const t = postingFor(rule({ currency: 'USD', amount: 999 }), '2026-11-02', { occurredAt: 'x', baseCurrency: 'INR', fxRate: 83.5, source: 'recurring' });
    expect(t.amount_base).toBe(83_417);
    expect(t.fx_rate).toBe(83.5);
  });
});

describe('obligationsIn', () => {
  const nov = periodOf('2026-11-07', 1);

  it('counts what is still due this period from next_due, overdue included', () => {
    const rent = rule({ id: 'rent', anchor_date: '2026-01-05', next_due: '2026-11-05' }); // overdue, unpaid
    const phone = rule({ id: 'jio', kind: 'bill', amount: 29_900, freq: 'daily', interval: 28, anchor_date: '2026-10-01', next_due: '2026-11-26' });
    const weekly = rule({ id: 'gym', amount: 10_000, freq: 'weekly', anchor_date: '2026-11-02', next_due: '2026-11-09' });
    // gym: 9, 16, 23, 30 Nov = 4 × ₹100
    expect(obligationsIn([rent, phone, weekly], nov, '2026-11-07')).toBe(800_000 + 29_900 + 40_000);
  });

  it('leaves out paid, paused, cancelled, deleted, income, transfers and trials', () => {
    const paid = rule({ id: 'a', anchor_date: '2026-01-05', next_due: '2026-12-05' });
    const paused = rule({ id: 'b', status: 'paused', next_due: '2026-11-20', anchor_date: '2026-01-20' });
    const gone = rule({ id: 'c', deleted_at: 'x', next_due: '2026-11-20', anchor_date: '2026-01-20' });
    const income = rule({ id: 'd', kind: 'income', next_due: '2026-11-20', anchor_date: '2026-01-20' });
    const sip = rule({ id: 'e', kind: 'sip', to_account_id: 'mf', next_due: '2026-11-20', anchor_date: '2026-01-20' });
    const trial = rule({ id: 'f', kind: 'subscription', amount: 12_900, anchor_date: '2026-12-03', next_due: '2026-12-03', trial_ends_on: '2026-12-03' });
    expect(obligationsIn([paid, paused, gone, income, sip, trial], nov, '2026-11-07')).toBe(0);
  });

  it('is 0 for a closed period and counts the whole of a future one', () => {
    const r = rule({ anchor_date: '2026-01-05', next_due: '2026-11-05' });
    expect(obligationsIn([r], periodOf('2026-10-07', 1), '2026-11-07')).toBe(0);
    expect(obligationsIn([r], periodOf('2026-12-07', 1), '2026-11-07')).toBe(800_000);
  });

  it('skips occurrences already recorded', () => {
    const r = rule({ id: 'rent', anchor_date: '2026-01-05', next_due: '2026-11-05' });
    expect(obligationsIn([r], nov, '2026-11-07', { paid: new Set(['recurring:rent:2026-11-05']) })).toBe(0);
  });

  it('works with a custom month start', () => {
    const p = periodOf('2026-11-07', 25); // 25 Oct – 24 Nov
    const r = rule({ anchor_date: '2026-01-26', next_due: '2026-11-26' });
    expect(obligationsIn([r], p, '2026-11-07')).toBe(0);
    const r2 = rule({ anchor_date: '2026-01-20', next_due: '2026-11-20' });
    expect(obligationsIn([r2], p, '2026-11-07')).toBe(800_000);
  });
});

describe('paidOccurrences', () => {
  it('reads dedupe keys and matches hand-logged payments to the nearest due date', () => {
    const r = rule({ id: 'rent', anchor_date: '2026-01-05' });
    const rules = new Map([[r.id, r]]);
    const dates: Record<string, string> = { a: '2026-11-04', b: '2026-10-05' };
    const paid = paidOccurrences(
      [
        { id: 'a', recurring_id: 'rent', dedupe_key: null, deleted_at: null },
        { id: 'b', recurring_id: 'rent', dedupe_key: 'recurring:rent:2026-10-05', deleted_at: null },
        { id: 'c', recurring_id: 'rent', dedupe_key: null, deleted_at: 'x' },
      ],
      (id) => dates[id],
      rules,
    );
    expect([...paid].sort()).toEqual(['recurring:rent:2026-10-05', 'recurring:rent:2026-11-05']);
  });
});

describe('upcoming', () => {
  it('lists overdue first, then the window, with the trial shown once', () => {
    const rent = rule({ id: 'rent', name: 'Rent', anchor_date: '2026-01-05', next_due: '2026-11-05' });
    const yt = rule({ id: 'yt', name: 'YouTube', kind: 'subscription', amount: 12_900, anchor_date: '2026-11-10', next_due: '2026-11-10', trial_ends_on: '2026-11-10' });
    const list = upcoming([rent, yt], '2026-11-07', '2026-11-14', '2026-11-07');
    expect(list.map((i) => [i.recurring.id, i.date, i.type, i.inDays])).toEqual([
      ['rent', '2026-11-05', 'due', -2],
      ['yt', '2026-11-10', 'trial', 3],
    ]);
  });

  it('filters kinds and skips paid occurrences', () => {
    const rent = rule({ id: 'rent', anchor_date: '2026-01-08', next_due: '2026-11-08' });
    const pay = rule({ id: 'pay', kind: 'income', anchor_date: '2026-01-08', next_due: '2026-11-08' });
    expect(upcoming([rent, pay], '2026-11-07', '2026-11-14', '2026-11-07', { kinds: ['bill'] }).map((i) => i.recurring.id)).toEqual(['rent']);
    expect(upcoming([rent], '2026-11-07', '2026-11-14', '2026-11-07', { paid: new Set(['recurring:rent:2026-11-08']) })).toEqual([]);
  });
});

describe('costs and prices', () => {
  it('normalises to monthly and yearly', () => {
    expect(monthlyCost(rule({ amount: 11_900 }))).toBe(11_900);
    expect(yearlyCost(rule({ amount: 11_900 }))).toBe(142_800);
    expect(monthlyCost(rule({ amount: 29_900, freq: 'daily', interval: 28 }))).toBe(32_481); // 299 × 365 / 336 = 324.81
    expect(yearlyCost(rule({ amount: 29_900, freq: 'daily', interval: 28 }))).toBe(389_768);
    expect(monthlyCost(rule({ amount: 149_900, freq: 'yearly' }))).toBe(12_492);
    expect(monthlyCost(rule({ amount: 10_000, freq: 'weekly' }))).toBe(43_452);
  });

  it('totals live subscriptions', () => {
    const t = subscriptionTotals(
      [
        rule({ id: 'a', kind: 'subscription', amount: 11_900 }),
        rule({ id: 'b', kind: 'subscription', amount: 149_900, freq: 'yearly' }),
        rule({ id: 'c', kind: 'subscription', amount: 19_900, status: 'cancelled' }),
        rule({ id: 'd', kind: 'bill', amount: 50_000 }),
      ],
      'INR',
    );
    expect(t).toEqual({ count: 2, monthly: 11_900 + 12_492, yearly: 142_800 + 149_900 });
  });

  it('reports a price change from the history', () => {
    const r = rule({ amount: 12_900, price_history: [{ on: '2026-10-11', amount: 11_900 }] });
    expect(priceChange(r)).toEqual({ from: 11_900, to: 12_900, delta: 1_000, percent: 8, since: '2026-10-11' });
    expect(priceChange(rule({ price_history: [] }))).toBeNull();
    expect(priceChange(rule({ amount: 100, price_history: [{ on: '2026-01-01', amount: 100 }] }))).toBeNull();
  });

  it('keeps the old price when the amount changes', () => {
    const r = rule({ amount: 11_900, price_history: [] });
    expect(withNewAmount(r, 12_900, '2026-11-07')).toEqual({ amount: 12_900, price_history: [{ on: '2026-11-07', amount: 11_900 }] });
    expect(withNewAmount(r, 11_900, '2026-11-07').price_history).toEqual([]);
  });

  it('notices when the last two payments agree on a new amount', () => {
    const r = rule({ id: 'sp', amount: 11_900 });
    const t = (amount: number, at: string) => ({ recurring_id: 'sp', amount, occurred_at: at, deleted_at: null });
    expect(paidAmountDrift(r, [t(13_900, '2026-11-01'), t(13_900, '2026-10-01'), t(11_900, '2026-09-01')])).toBe(13_900);
    expect(paidAmountDrift(r, [t(13_900, '2026-11-01'), t(11_900, '2026-10-01')])).toBeNull();
  });
});

describe('detectRecurring', () => {
  let n = 0;
  const tx = (date: string, amount: number, payee: string, o: Partial<DetectInput> = {}): DetectInput => ({
    id: `t${n++}`,
    date,
    amount,
    payee,
    payee_id: null,
    kind: 'expense',
    category_id: 'subs',
    account_id: 'card',
    mode_id: 'cc',
    recurring_id: null,
    ...o,
  });

  const noisy = (): DetectInput[] => [
    // Spotify on the 9th, monthly, one charge a day late
    tx('2026-06-09', 11_900, 'SPOTIFY*Premium'),
    tx('2026-07-09', 11_900, 'Spotify Premium'),
    tx('2026-08-10', 11_900, 'Spotify'),
    tx('2026-09-09', 11_900, 'Spotify'),
    tx('2026-10-09', 11_900, 'spotify'),
    // Jio every 28 days
    tx('2026-07-15', 29_900, 'Jio'),
    tx('2026-08-12', 29_900, 'Jio'),
    tx('2026-09-09', 29_900, 'Jio'),
    tx('2026-10-07', 29_900, 'Jio'),
    tx('2026-11-04', 29_900, 'Jio'),
    // Swiggy: frequent but irregular amounts and days
    tx('2026-10-01', 34_000, 'Swiggy'),
    tx('2026-10-03', 18_000, 'Swiggy'),
    tx('2026-10-09', 52_000, 'Swiggy'),
    tx('2026-10-21', 9_000, 'Swiggy'),
    tx('2026-11-01', 41_000, 'Swiggy'),
    // A gym that stopped in July
    tx('2026-03-01', 150_000, 'Cult'),
    tx('2026-04-01', 150_000, 'Cult'),
    tx('2026-05-01', 150_000, 'Cult'),
    // Weekly badminton court
    tx('2026-10-04', 20_000, 'Court booking', { category_id: 'sports' }),
    tx('2026-10-11', 20_000, 'Court booking', { category_id: 'sports' }),
    tx('2026-10-18', 22_000, 'Court booking', { category_id: 'sports' }),
    tx('2026-10-25', 20_000, 'Court booking', { category_id: 'sports' }),
    tx('2026-11-01', 20_000, 'Court booking', { category_id: 'sports' }),
  ];

  it('finds regular payees in noisy history and ignores irregular or stopped ones', () => {
    const found = detectRecurring(noisy(), { today: '2026-11-07' });
    const by = new Map(found.map((d) => [d.key, d]));
    expect([...by.keys()].sort()).toEqual(['court', 'jio', 'spotify']);
    expect(by.get('spotify')).toMatchObject({ freq: 'monthly', interval: 1, amount: 11_900, next: '2026-11-09', count: 5, category_id: 'subs', kind: 'subscription' });
    expect(by.get('jio')).toMatchObject({ freq: 'daily', interval: 28, next: '2026-12-02' });
    expect(by.get('court')).toMatchObject({ freq: 'weekly', interval: 1, amount: 20_000, category_id: 'sports' });
  });

  it('respects dismissals and existing rules', () => {
    const found = detectRecurring(noisy(), {
      today: '2026-11-07',
      dismissed: new Set(['jio']),
      existing: [rule({ name: 'Spotify', kind: 'subscription' })],
    });
    expect(found.map((d) => d.key)).toEqual(['court']);
  });

  it('needs at least three payments', () => {
    expect(detectRecurring([tx('2026-09-09', 100, 'X'), tx('2026-10-09', 100, 'X')], { today: '2026-11-01' })).toEqual([]);
  });

  it('ignores transactions already linked to a rule', () => {
    const list = noisy().map((t) => (t.payee?.toLowerCase().startsWith('spotify') ? { ...t, recurring_id: 'r' } : t));
    expect(detectRecurring(list, { today: '2026-11-07' }).map((d) => d.key)).not.toContain('spotify');
  });

  it('handles empty input', () => {
    expect(detectRecurring([], { today: '2026-11-07' })).toEqual([]);
  });
});

describe('postingFor currency conversion', () => {
  it('correctly scales amount_base across currencies with different minor digits', () => {
    // JPY has 0 minor digits: 1,000 JPY @ 0.55 INR/JPY = 550 INR (55,000 paise)
    const jpyRule = rule({
      id: 'sub-jp',
      currency: 'JPY',
      amount: 1000,
      kind: 'subscription',
    });
    const jpyPost = postingFor(jpyRule, '2026-11-08', {
      occurredAt: '2026-11-08T10:00:00.000Z',
      baseCurrency: 'INR',
      fxRate: 0.55,
      source: 'recurring',
    });
    expect(jpyPost.amount).toBe(1000);
    expect(jpyPost.currency).toBe('JPY');
    expect(jpyPost.amount_base).toBe(55000); // 550.00 INR = 55000 paise

    // KWD has 3 minor digits: 1.000 KWD (1000 fils) @ 270 INR/KWD = 270 INR (27,000 paise)
    const kwdRule = rule({
      id: 'sub-kwd',
      currency: 'KWD',
      amount: 1000,
      kind: 'bill',
    });
    const kwdPost = postingFor(kwdRule, '2026-11-08', {
      occurredAt: '2026-11-08T10:00:00.000Z',
      baseCurrency: 'INR',
      fxRate: 270,
      source: 'recurring',
    });
    expect(kwdPost.amount).toBe(1000);
    expect(kwdPost.amount_base).toBe(27000);

    // USD (2 digits) to INR (2 digits): $10.00 (1000 cents) @ 84.1 INR/USD = 841.00 INR (84,100 paise)
    const usdRule = rule({
      id: 'sub-usd',
      currency: 'USD',
      amount: 1000,
      kind: 'subscription',
    });
    const usdPost = postingFor(usdRule, '2026-11-08', {
      occurredAt: '2026-11-08T10:00:00.000Z',
      baseCurrency: 'INR',
      fxRate: 84.1,
      source: 'recurring',
    });
    expect(usdPost.amount).toBe(1000);
    expect(usdPost.amount_base).toBe(84100);
  });
});


