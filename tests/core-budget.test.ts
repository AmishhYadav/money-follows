import { describe, expect, it } from 'vitest';
import type { Budget, BudgetOverride, Category, Transaction } from '@core/types.ts';
import { periodOf, shiftPeriod } from '@core/dates.ts';
import { linesByTxn } from '@core/ledger.ts';
import {
  alertLevel,
  budgetFor,
  childrenOf,
  evaluateBudgets,
  forecastMonthEnd,
  historyFromIndex,
  indexSpend,
  levelOf,
  niceUp,
  pace,
  pinsForChange,
  rolloverFor,
  roundToUnit,
  safeToSpend,
  statusOf,
  suggestBudgets,
  totalIn,
} from '@core/budget.ts';

const R = (rupees: number) => rupees * 100;
let n = 0;
const id = (p: string) => `${p}-${++n}`;

function budget(over: Partial<Budget> = {}): Budget {
  return { id: id('b'), user_id: 'u', deleted_at: null, category_id: null, amount: R(1000), rollover: false, starts_on: '2026-01-01', ...over };
}
function override(b: Budget, period_start: string, amount: number, extra: Partial<BudgetOverride> = {}): BudgetOverride {
  return { id: id('o'), user_id: 'u', deleted_at: null, budget_id: b.id, period_start, amount, ...extra };
}
function cat(idv: string, over: Partial<Category> = {}): Category {
  return {
    id: idv, user_id: 'u', deleted_at: null, parent_id: null, name: idv, kind: 'expense', icon: 'x', color: 'gray',
    budget_type: 'flexible', system_key: null, archived: false, position: 0, ...over,
  };
}
function spend(date: string, amount: number, over: Partial<Transaction> = {}): Transaction {
  return {
    id: id('t'), user_id: 'u', deleted_at: null, kind: 'expense', amount, currency: 'INR', fx_rate: 1, amount_base: amount,
    account_id: null, to_account_id: null, to_amount: null, category_id: 'food', payee_id: null, payee: null, mode_id: null,
    occurred_at: `${date}T06:00:00.000Z`, note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
    recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
    dedupe_key: null, meta: {}, ...over,
  };
}
const dateOf = (t: Transaction) => t.occurred_at.slice(0, 10);

describe('pace', () => {
  it('counts today as gone: day 1, mid month and the last day (30-day month)', () => {
    const nov = periodOf('2026-11-15', 1);
    expect(pace(R(3000), nov, '2026-11-01')).toMatchObject({ day: 1, days: 30, expected: R(100) });
    expect(pace(R(3000), nov, '2026-11-15')).toMatchObject({ day: 15, expected: R(1500), fraction: 0.5 });
    expect(pace(R(3000), nov, '2026-11-30')).toMatchObject({ day: 30, expected: R(3000), fraction: 1 });
  });
  it('handles 28 and 31 day months', () => {
    const feb = periodOf('2027-02-10', 1);
    expect(pace(R(2800), feb, '2027-02-01').expected).toBe(R(100));
    expect(pace(R(2800), feb, '2027-02-28').expected).toBe(R(2800));
    const dec = periodOf('2026-12-10', 1);
    expect(pace(R(3100), dec, '2026-12-01').expected).toBe(R(100));
    expect(pace(R(3100), dec, '2026-12-31').expected).toBe(R(3100));
  });
  it('follows a custom start day (25 Oct to 24 Nov is 31 days)', () => {
    const p = periodOf('2026-11-04', 25);
    expect(p.start).toBe('2026-10-25');
    expect(pace(R(3100), p, '2026-10-25')).toMatchObject({ day: 1, days: 31, expected: R(100) });
    expect(pace(R(3100), p, '2026-11-24').expected).toBe(R(3100));
  });
  it('is complete after the period and empty before it', () => {
    const nov = periodOf('2026-11-15', 1);
    expect(pace(R(3000), nov, '2026-12-05').fraction).toBe(1);
    expect(pace(R(3000), nov, '2026-10-30')).toMatchObject({ day: 0, expected: 0 });
  });
});

describe('budgetFor and overrides', () => {
  const nov = periodOf('2026-11-15', 1);
  const oct = shiftPeriod(nov, -1, 1);
  it('picks the overall (null) or the category budget', () => {
    const all = budget();
    const food = budget({ category_id: 'food', amount: R(300) });
    expect(budgetFor([all, food], [], null, nov)?.limit).toBe(R(1000));
    expect(budgetFor([all, food], [], 'food', nov)?.limit).toBe(R(300));
    expect(budgetFor([all, food], [], 'fun', nov)).toBeNull();
  });
  it('an override changes its own period only', () => {
    const b = budget();
    const ov = [override(b, nov.start, R(1500))];
    expect(budgetFor([b], ov, null, nov)).toMatchObject({ limit: R(1500), base: R(1000) });
    expect(budgetFor([b], ov, null, oct)?.limit).toBe(R(1000));
    expect(budgetFor([b], ov, null, shiftPeriod(nov, 1, 1))?.limit).toBe(R(1000));
  });
  it('ignores a deleted override and a deleted budget', () => {
    const b = budget();
    expect(budgetFor([b], [override(b, nov.start, R(5), { deleted_at: '2026-11-02T00:00:00Z' })], null, nov)?.limit).toBe(R(1000));
    expect(budgetFor([{ ...b, deleted_at: 'x' }], [], null, nov)).toBeNull();
  });
  it('does not apply before its start', () => {
    const b = budget({ starts_on: '2026-11-10' });
    expect(budgetFor([b], [], null, oct)).toBeNull();
    expect(budgetFor([b], [], null, nov)?.limit).toBe(R(1000));
  });
});

describe('status', () => {
  const nov = periodOf('2026-11-15', 1);
  const mid = pace(R(1000), nov, '2026-11-15'); // expects ₹500
  it('under when at or below the pace line and under 80%', () => {
    expect(statusOf(R(400), R(1000), mid)).toEqual({ status: 'under', word: 'Under' });
    expect(statusOf(R(500), R(1000), mid).status).toBe('under');
  });
  it('close when ahead of pace or at 80%', () => {
    expect(statusOf(R(600), R(1000), mid)).toEqual({ status: 'close', word: 'Close' });
    expect(statusOf(R(800), R(1000), null).status).toBe('close');
    expect(statusOf(R(799), R(1000), null).status).toBe('under');
  });
  it('over only past the limit (exactly the limit is used up, not over)', () => {
    expect(statusOf(R(1000), R(1000), null).status).toBe('close');
    expect(statusOf(R(1001), R(1000), null)).toEqual({ status: 'over', word: 'Over' });
  });
  it('copes with a zero or negative limit', () => {
    expect(statusOf(0, 0, null).status).toBe('under');
    expect(statusOf(1, 0, null).status).toBe('over');
    expect(statusOf(0, -500, null).status).toBe('under');
  });
});

describe('safe to spend', () => {
  it('splits what is left across the days left, today included', () => {
    expect(safeToSpend({ limit: R(3000), spent: R(900), reserved: 0, plannedGoals: 0, daysLeft: 10 })).toBe(R(210));
  });
  it('takes bills and planned goal savings off first', () => {
    expect(safeToSpend({ limit: R(3000), spent: R(900), reserved: R(500), plannedGoals: R(200), daysLeft: 10 })).toBe(R(140));
  });
  it('is 0 when nothing is left or spending is over', () => {
    expect(safeToSpend({ limit: R(1000), spent: R(1000), reserved: 0, plannedGoals: 0, daysLeft: 5 })).toBe(0);
    expect(safeToSpend({ limit: R(1000), spent: R(1500), reserved: 0, plannedGoals: 0, daysLeft: 5 })).toBe(0);
    expect(safeToSpend({ limit: R(1000), spent: R(800), reserved: R(300), plannedGoals: 0, daysLeft: 5 })).toBe(0);
  });
  it('is 0 with no days left, and the whole remainder on the last day', () => {
    expect(safeToSpend({ limit: R(1000), spent: 0, reserved: 0, plannedGoals: 0, daysLeft: 0 })).toBe(0);
    expect(safeToSpend({ limit: R(1000), spent: R(400), reserved: 0, plannedGoals: 0, daysLeft: 1 })).toBe(R(600));
  });
  it('floors to whole paise', () => {
    expect(safeToSpend({ limit: 1000, spent: 0, reserved: 0, plannedGoals: 0, daysLeft: 3 })).toBe(333);
  });
});

describe('forecast', () => {
  const nov = periodOf('2026-11-15', 1);
  it('carries the daily pace forward and adds the bills still due', () => {
    // 10 days gone, ₹2,000 spent of which ₹1,000 was rent: everyday pace ₹100/day for 20 more days.
    const f = forecastMonthEnd({ spent: R(2000), fixedSpent: R(1000), reserved: R(500), limit: R(5000), period: nov, today: '2026-11-10' });
    expect(f.dailyRate).toBe(R(100));
    expect(f.projected).toBe(R(2000) + R(2000) + R(500));
    expect(f.overBy).toBe(R(4500) - R(5000));
    expect(f.reliable).toBe(true);
  });
  it('is not reliable in the first days', () => {
    expect(forecastMonthEnd({ spent: R(900), period: nov, today: '2026-11-02' }).reliable).toBe(false);
    expect(forecastMonthEnd({ spent: R(900), period: nov, today: '2026-11-05' }).reliable).toBe(true);
  });
  it('is just what was spent once the period is closed', () => {
    const f = forecastMonthEnd({ spent: R(2000), reserved: R(500), limit: R(1500), period: nov, today: '2026-12-02' });
    expect(f.projected).toBe(R(2000));
    expect(f.overBy).toBe(R(500));
  });
  it('is spent plus bills before the period starts', () => {
    const f = forecastMonthEnd({ spent: 0, reserved: R(500), period: nov, today: '2026-10-28' });
    expect(f.projected).toBe(R(500));
    expect(f.reliable).toBe(false);
    expect(f.overBy).toBeNull();
  });
  it('never lets refunds make the daily rate negative', () => {
    expect(forecastMonthEnd({ spent: R(100), fixedSpent: R(300), period: nov, today: '2026-11-10' }).dailyRate).toBe(0);
  });
});

describe('alerts', () => {
  it('reports the level reached', () => {
    expect(levelOf(R(79), R(100))).toBe(0);
    expect(levelOf(R(80), R(100))).toBe(80);
    expect(levelOf(R(99), R(100))).toBe(80);
    expect(levelOf(R(100), R(100))).toBe(100);
    expect(levelOf(R(1), 0)).toBe(100);
  });
  it('fires 80 and 100 once each per period', () => {
    let seen: 0 | 80 | 100 = 0;
    const step = (spent: number) => {
      const a = alertLevel(R(spent), R(100), seen);
      if (a > seen) seen = a;
      return a;
    };
    expect(step(50)).toBe(0);
    expect(step(80)).toBe(80);
    expect(step(85)).toBe(0);
    expect(step(95)).toBe(0);
    expect(step(100)).toBe(100);
    expect(step(130)).toBe(0);
    // Undo back under and spend again: still silent.
    expect(step(60)).toBe(0);
    expect(step(120)).toBe(0);
  });
  it('a jump past 80 reports 100 only', () => {
    expect(alertLevel(R(120), R(100), 0)).toBe(100);
    expect(alertLevel(R(120), R(100), 80)).toBe(100);
    expect(alertLevel(R(120), R(100), 100)).toBe(0);
  });
});

describe('rollover', () => {
  const nov = periodOf('2026-11-15', 1);
  const spentBy = (m: Record<string, number>) => (p: { start: string }) => m[p.start] ?? 0;

  it('is 0 without rollover or before the first period', () => {
    expect(rolloverFor(budget({ rollover: false }), [], () => 0, nov, 1)).toBe(0);
    expect(rolloverFor(budget({ rollover: true, starts_on: '2026-11-03' }), [], () => 0, nov, 1)).toBe(0);
  });
  it('carries unspent money forward along a chain, counting each period once', () => {
    const b = budget({ rollover: true, starts_on: '2026-08-10', amount: R(1000) });
    const spent = spentBy({ '2026-08-01': R(400), '2026-09-01': R(1200), '2026-10-01': R(500) });
    // Aug: 1000−400 = 600 · Sep: 1000+600−1200 = 400 · Oct: 1000+400−500 = 900
    expect(rolloverFor(b, [], spent, nov, 1)).toBe(R(900));
    expect(rolloverFor(b, [], spent, shiftPeriod(nov, -1, 1), 1)).toBe(R(400));
    expect(rolloverFor(b, [], spent, shiftPeriod(nov, -2, 1), 1)).toBe(R(600));
  });
  it('carries overspending as less to use next time', () => {
    const b = budget({ rollover: true, starts_on: '2026-10-01', amount: R(1000) });
    expect(rolloverFor(b, [], spentBy({ '2026-10-01': R(1300) }), nov, 1)).toBe(-R(300));
  });
  it('an override changes its own period, and the carry through it', () => {
    const b = budget({ rollover: true, starts_on: '2026-08-10', amount: R(1000) });
    const spent = spentBy({ '2026-08-01': R(400), '2026-09-01': R(1200), '2026-10-01': R(500) });
    const ov = [override(b, '2026-09-01', R(1500))];
    // Sep: 1500+600−1200 = 900 · Oct: 1000+900−500 = 1400
    expect(rolloverFor(b, ov, spent, nov, 1)).toBe(R(1400));
    // The override for November itself does not touch the carry into November.
    expect(rolloverFor(b, [override(b, nov.start, R(9999))], spent, nov, 1)).toBe(R(900));
  });
  it('looks back at most 24 periods', () => {
    const b = budget({ rollover: true, starts_on: '2020-01-01', amount: R(100) });
    // Nothing is ever spent: 24 periods of ₹100.
    expect(rolloverFor(b, [], () => 0, nov, 1)).toBe(R(2400));
  });
  it('works with a custom start day across a year boundary', () => {
    const jan = periodOf('2027-01-10', 25); // 25 Dec 2026 – 24 Jan 2027
    const b = budget({ rollover: true, starts_on: '2026-10-26', amount: R(1000) });
    const spent = spentBy({ '2026-10-25': R(250), '2026-11-25': R(1000), '2026-12-25': R(100) });
    expect(jan.start).toBe('2026-12-25');
    // Oct25: 1000−250 = 750 · Nov25: 1000+750−1000 = 750 → carry into the Dec 25 period = 750
    expect(rolloverFor(b, [], spentBy({ '2026-10-25': R(250), '2026-11-25': R(1000) }), jan, 25)).toBe(R(750));
    // and Jan 25's carry includes Dec 25 once: 1000+750−100 = 1650
    expect(rolloverFor(b, [], spent, shiftPeriod(jan, 1, 25), 25)).toBe(R(1650));
  });
});

describe('pinsForChange', () => {
  const nov = periodOf('2026-11-15', 1);
  it('pins the old amount onto earlier periods without an override', () => {
    const b = budget({ starts_on: '2026-08-10', amount: R(1000) });
    const pins = pinsForChange({ budget: b, overrides: [override(b, '2026-09-01', R(1200))], newAmount: R(1500), current: nov, startDay: 1 });
    expect(pins).toEqual([
      { period_start: '2026-08-01', amount: R(1000) },
      { period_start: '2026-10-01', amount: R(1000) },
    ]);
  });
  it('closed months keep their limit once the pins are written', () => {
    const b = budget({ starts_on: '2026-08-10', amount: R(1000) });
    const pins = pinsForChange({ budget: b, overrides: [], newAmount: R(1500), current: nov, startDay: 1 });
    const pinned = pins.map((p) => override(b, p.period_start, p.amount));
    const changed = { ...b, amount: R(1500) };
    for (const back of [1, 2, 3]) expect(budgetFor([changed], pinned, null, shiftPeriod(nov, -back, 1))?.limit).toBe(R(1000));
    expect(budgetFor([changed], pinned, null, nov)?.limit).toBe(R(1500));
  });
  it('writes nothing when the amount does not change', () => {
    const b = budget({ starts_on: '2026-08-10' });
    expect(pinsForChange({ budget: b, overrides: [], newAmount: b.amount, current: nov, startDay: 1 })).toEqual([]);
  });
  it('writes nothing for a budget that started this period', () => {
    const b = budget({ starts_on: '2026-11-03' });
    expect(pinsForChange({ budget: b, overrides: [], newAmount: R(5), current: nov, startDay: 1 })).toEqual([]);
  });
});

describe('suggestions', () => {
  it('averages the last three months, rounds up and ranks by size', () => {
    const s = suggestBudgets({
      totals: [R(9000), R(11000), R(10000)],
      categories: [
        { category_id: 'food', spent: [R(2900), R(3100), R(3050)] },
        { category_id: 'fun', spent: [R(400), R(0), R(800)] },
        { category_id: 'tiny', spent: [R(50), R(100), R(0)] },
      ],
    });
    expect(s.months).toBe(3);
    expect(s.overallAverage).toBe(R(10000));
    expect(s.overall).toBe(R(10000));
    expect(s.categories.map((c) => c.category_id)).toEqual(['food', 'fun']);
    expect(s.categories[0]).toMatchObject({ average: 301667, amount: R(3100) });
    expect(s.categories[1]).toMatchObject({ average: R(400), amount: R(400) });
  });
  it('ignores months with no spending (before logging started)', () => {
    const s = suggestBudgets({ totals: [0, R(6000), R(8000)], categories: [{ category_id: 'food', spent: [0, R(2000), R(3000)] }] });
    expect(s.months).toBe(2);
    expect(s.overallAverage).toBe(R(7000));
    expect(s.categories[0].average).toBe(R(2500));
  });
  it('suggests nothing without history', () => {
    expect(suggestBudgets({ totals: [0, 0, 0], categories: [] })).toEqual({ months: 0, overall: 0, overallAverage: 0, categories: [] });
  });
  it('keeps at most 8 categories', () => {
    const categories = Array.from({ length: 12 }, (_, i) => ({ category_id: `c${i}`, spent: [R(1000 + i * 10), R(1000), R(1000)] }));
    expect(suggestBudgets({ totals: [R(20000), R(20000), R(20000)], categories }).categories).toHaveLength(8);
  });
  it('rounds up to tidy figures', () => {
    expect(niceUp(R(341))).toBe(R(350));
    expect(niceUp(R(1230))).toBe(R(1300));
    expect(niceUp(R(10200))).toBe(R(10500));
    expect(niceUp(R(51200))).toBe(R(52000));
    expect(niceUp(R(1000))).toBe(R(1000));
    expect(niceUp(0)).toBe(0);
  });
  it('builds history from the index, rolling sub-categories into their top-level category', () => {
    const cats = [cat('food'), cat('eating-out', { parent_id: 'food' })];
    const isExp = () => true;
    const txns = [
      spend('2026-08-05', R(300), { category_id: 'food' }),
      spend('2026-09-05', R(200), { category_id: 'eating-out' }),
      spend('2026-09-06', R(100), { category_id: 'food' }),
      spend('2026-10-06', R(50), { category_id: null }),
    ];
    const idx = indexSpend(txns, dateOf, new Map(), isExp, 1);
    const parent = new Map(cats.map((c) => [c.id, c.parent_id]));
    const h = historyFromIndex(idx, periodOf('2026-11-10', 1), 3, 1, (cid) => parent.get(cid) ?? null);
    expect(h.totals).toEqual([R(300), R(300), R(50)]);
    expect(h.categories).toEqual([{ category_id: 'food', spent: [R(300), R(300), 0] }]);
  });
});

describe('spending index reconciles with the ledger', () => {
  // The same rules usePeriodSummary applies, written out straight from ledger.ts for comparison.
  const isExp = (cid: string | null) => cid !== 'salary';
  const rows = [
    spend('2026-01-31', R(100)),
    spend('2026-02-01', R(200)),
    spend('2026-02-24', R(300)),
    spend('2026-02-25', R(400)),
    spend('2026-02-28', R(500)),
    spend('2026-03-01', R(600)),
    spend('2026-12-31', R(700)),
    spend('2027-01-01', R(800)),
    spend('2027-01-24', R(900)),
    spend('2027-01-25', R(1000)),
    spend('2026-02-10', R(250), { my_share: R(100) }), // a split dinner: only my share
    spend('2026-02-11', R(999), { exclude_from_budget: true }),
    spend('2026-02-12', R(999), { deleted_at: '2026-02-13T00:00:00Z' }),
    spend('2026-02-12', R(999), { kind: 'transfer' }),
    spend('2026-02-14', R(80), { kind: 'income', category_id: 'food' }), // a refund nets its category
    spend('2026-02-15', R(5000), { kind: 'income', category_id: 'salary' }), // real income is not spending
    spend('2026-02-16', R(75), { recurring_id: 'rent' }),
  ];
  for (const startDay of [1, 5, 25, 28]) {
    it(`every period total matches a straight sum (month starts on day ${startDay})`, () => {
      const idx = indexSpend(rows, dateOf, linesByTxn([]), isExp, startDay);
      const expected = new Map<string, number>();
      for (const t of rows) {
        if (t.deleted_at || t.exclude_from_budget || t.kind === 'transfer') continue;
        let amount = 0;
        if (t.kind === 'expense') amount = t.my_share ?? t.amount;
        else if (t.kind === 'income' && isExp(t.category_id)) amount = -t.amount;
        else continue;
        const key = periodOf(dateOf(t), startDay).start;
        expected.set(key, (expected.get(key) ?? 0) + amount);
      }
      expect(idx.size).toBe(expected.size);
      for (const [start, sum] of expected) expect(idx.get(start)?.total, start).toBe(sum);
      // The grand total is unchanged by how periods are cut.
      let all = 0;
      for (const v of idx.values()) all += v.total;
      expect(all).toBe([...expected.values()].reduce((a, b) => a + b, 0));
    });
  }
  it('February with a calendar month, and the day before and after the 25th', () => {
    const feb = periodOf('2026-02-10', 1);
    const idx = indexSpend(rows, dateOf, linesByTxn([]), isExp, 1);
    // 200+300+400+500 + my share 100 + 75 rent − 80 refund
    expect(totalIn(idx, feb)).toBe(R(200 + 300 + 400 + 500 + 100 + 75 - 80));
    expect(idx.get(feb.start)?.fixed).toBe(R(75));
    const p25 = periodOf('2026-02-25', 25);
    expect(p25.start).toBe('2026-02-25');
    expect(totalIn(indexSpend(rows, dateOf, linesByTxn([]), isExp, 25), periodOf('2026-02-24', 25))).toBeGreaterThan(0);
  });
});

describe('evaluateBudgets', () => {
  const cats = [cat('food', { position: 1 }), cat('eating-out', { parent_id: 'food' }), cat('shopping', { position: 2, budget_type: 'fixed' })];
  const isExp = () => true;
  const today = '2026-11-15';
  const nov = periodOf(today, 1);

  it('rolls sub-categories into the category budget and paces only flexible ones', () => {
    const all = budget({ amount: R(10000) });
    const food = budget({ category_id: 'food', amount: R(3000) });
    const shop = budget({ category_id: 'shopping', amount: R(2000) });
    const idx = indexSpend(
      [
        spend('2026-11-02', R(1000), { category_id: 'food' }),
        spend('2026-11-03', R(500), { category_id: 'eating-out' }),
        spend('2026-11-04', R(1800), { category_id: 'shopping' }),
        spend('2026-11-05', R(200), { category_id: null }),
      ],
      dateOf,
      new Map(),
      isExp,
      1,
    );
    const set = evaluateBudgets({ budgets: [all, food, shop], overrides: [], categories: cats, index: idx, period: nov, today, startDay: 1 });
    expect(set.overall).toMatchObject({ spent: R(3500), limit: R(10000), left: R(6500), status: 'under' });
    expect(set.overall?.pace?.expected).toBe(R(5000));
    expect(set.categories.map((c) => c.categoryId)).toEqual(['food', 'shopping']);
    expect(set.categories[0]).toMatchObject({ spent: R(1500), available: R(3000), status: 'under' });
    expect(set.categories[0].pace).not.toBeNull();
    // Fixed: not paced, 90% used so close.
    expect(set.categories[1]).toMatchObject({ spent: R(1800), status: 'close', pace: null });
    expect(childrenOf(cats).get('food')).toEqual(['eating-out']);
  });

  it('adds the carry to what is available and applies this period override only', () => {
    const food = budget({ category_id: 'food', amount: R(1000), rollover: true, starts_on: '2026-09-01' });
    const idx = indexSpend([spend('2026-09-10', R(400)), spend('2026-10-10', R(1300)), spend('2026-11-02', R(700))], dateOf, new Map(), isExp, 1);
    const ov = [override(food, nov.start, R(1200))];
    const set = evaluateBudgets({ budgets: [food], overrides: ov, categories: cats, index: idx, period: nov, today, startDay: 1 });
    // Carry: Sep 1000−400 = 600; Oct 1000+600−1300 = 300. November: 1200 (override) + 300.
    expect(set.categories[0]).toMatchObject({ carry: R(300), limit: R(1200), available: R(1500), overridden: true, spent: R(700), left: R(800) });
    // October is unchanged by November's override.
    const oct = evaluateBudgets({ budgets: [food], overrides: ov, categories: cats, index: idx, period: shiftPeriod(nov, -1, 1), today, startDay: 1 });
    expect(oct.categories[0]).toMatchObject({ carry: R(600), limit: R(1000), available: R(1600), spent: R(1300), overridden: false });
  });

  it('skips budgets that have not started, are deleted, or sit on an income or missing category', () => {
    const later = budget({ category_id: 'food', starts_on: '2026-12-01' });
    const gone = budget({ category_id: 'shopping', deleted_at: 'x' });
    const orphan = budget({ category_id: 'nope' });
    const incomeCat = cat('salary', { kind: 'income' });
    const onIncome = budget({ category_id: 'salary' });
    const set = evaluateBudgets({
      budgets: [later, gone, orphan, onIncome], overrides: [], categories: [...cats, incomeCat], index: new Map(), period: nov, today, startDay: 1,
    });
    expect(set.overall).toBeNull();
    expect(set.categories).toEqual([]);
  });
});

describe('roundToUnit', () => {
  it('rounds to the nearest rupee instead of dropping the paise', () => {
    expect(roundToUnit(285979)).toBe(286000); // ₹2,859.79 reads ₹2,860
    expect(roundToUnit(285949)).toBe(285900);
    expect(roundToUnit(285950)).toBe(286000);
    expect(roundToUnit(-285979)).toBe(-286000);
    expect(roundToUnit(0)).toBe(0);
  });
});
