import { describe, expect, it } from 'vitest';
import type { Category, Recurring, Transaction, TransactionLine } from '@core/types.ts';
import { periodOf, shiftPeriod } from '@core/dates.ts';
import { incomeOf, linesByTxn, spendParts } from '@core/ledger.ts';
import { indexSpend } from '@core/budget.ts';
import {
  annualCost,
  buildBooks,
  byMode,
  calendarYearSeries,
  cashFlow,
  comparePeriods,
  forecastReport,
  groupReport,
  heatmap,
  homeInsight,
  moneyFlow,
  monthlySeries,
  recap,
  rowsForCategory,
  rowsIn,
  spendingByCategory,
  subscriptionsPerYear,
  topPayees,
  weekdayPattern,
  withSay,
  yearReview,
  FROM_SAVINGS,
  LEFT_OVER,
  OTHER,
} from '@core/reports.ts';
import { buildFixture } from '../scripts/qa/fixture.mjs';

const TZ = 'Asia/Kolkata';
let n = 0;
const id = () => `id-${++n}`;

function cat(over: Partial<Category> & { name: string }): Category {
  return {
    id: id(), user_id: 'u', deleted_at: null, parent_id: null, kind: 'expense', icon: 'tag', color: 'orange', budget_type: 'flexible',
    system_key: null, archived: false, position: 0, ...over,
  };
}

function txn(over: Partial<Transaction> = {}): Transaction {
  const amount = over.amount ?? 10000;
  return {
    id: id(), user_id: 'u', deleted_at: null, kind: 'expense', amount, currency: 'INR', fx_rate: 1, amount_base: amount,
    account_id: null, to_account_id: null, to_amount: null, category_id: null, payee_id: null, payee: null, mode_id: null,
    occurred_at: '2026-11-03T06:00:00Z', note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
    recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
    dedupe_key: null, meta: {}, ...over,
  };
}

// On this day (IST) the instant is 11:30; midday UTC-safe values keep dates unambiguous.
const at = (date: string, time = '06:00:00') => `${date}T${time}Z`;

const food = cat({ name: 'Food & dining', color: 'orange' });
const delivery = cat({ name: 'Food delivery', color: 'orange', parent_id: food.id });
const eating = cat({ name: 'Eating out', color: 'orange', parent_id: food.id });
const travel = cat({ name: 'Travel', color: 'mint' });
const allowance = cat({ name: 'Allowance', kind: 'income', color: 'green' });
const refunds = cat({ name: 'Refunds', kind: 'income', color: 'mint' });
const categories = [food, delivery, eating, travel, allowance, refunds];

function books(txns: Transaction[], lines: TransactionLine[] = []) {
  return buildBooks({ txns, lines: linesByTxn(lines), categories, timeZone: TZ });
}

describe('buildBooks and rowsIn', () => {
  it('keeps my share, nets refunds, and leaves transfers, adjustments and deleted rows out', () => {
    const b = books([
      txn({ amount: 90000, my_share: 30000, category_id: delivery.id }), // dinner for three
      txn({ kind: 'income', amount: 5000, category_id: food.id }), // refund
      txn({ kind: 'transfer', amount: 50000, account_id: 'a', to_account_id: 'b' }),
      txn({ kind: 'adjustment', amount: 1234 }),
      txn({ amount: 99999, category_id: food.id, deleted_at: '2026-11-04T00:00:00Z' }),
    ]);
    expect(b.rows).toHaveLength(2);
    const c = cashFlow(b, '2026-11-01', '2026-11-30');
    expect(c.spent).toBe(25000);
    expect(c.income).toBe(0);
  });

  it('splits one transaction across category lines by weight', () => {
    const t = txn({ amount: 10000, category_id: food.id });
    const lines: TransactionLine[] = [
      { id: id(), user_id: 'u', deleted_at: null, transaction_id: t.id, category_id: delivery.id, amount: 7000, note: null, position: 0 },
      { id: id(), user_id: 'u', deleted_at: null, transaction_id: t.id, category_id: travel.id, amount: 3000, note: null, position: 1 },
    ];
    const s = spendingByCategory(books([t], lines), '2026-11-01', '2026-11-30');
    expect(s.slices.map((x) => [x.name, x.amount])).toEqual([['Food & dining', 7000], ['Travel', 3000]]);
  });

  it('slices by date inclusively and skips excluded rows unless asked', () => {
    const b = books([
      txn({ occurred_at: at('2026-10-31'), category_id: food.id }),
      txn({ occurred_at: at('2026-11-01'), category_id: food.id }),
      txn({ occurred_at: at('2026-11-30'), category_id: food.id, exclude_from_budget: true }),
      txn({ occurred_at: at('2026-12-01'), category_id: food.id }),
    ]);
    expect(rowsIn(b, '2026-11-01', '2026-11-30')).toHaveLength(1);
    expect(rowsIn(b, '2026-11-01', '2026-11-30', true)).toHaveLength(2);
  });
});

describe('spendingByCategory', () => {
  const txns = [
    txn({ amount: 40000, category_id: delivery.id }),
    txn({ amount: 25000, category_id: eating.id }),
    txn({ amount: 10000, category_id: food.id }), // on the parent itself
    txn({ amount: 30000, category_id: travel.id }),
    txn({ amount: 5000, category_id: null }),
    txn({ kind: 'income', amount: 8000, category_id: travel.id }), // a refund
  ];

  it('rolls sub-categories into their parent, refunds netted, largest first', () => {
    const s = spendingByCategory(books(txns), '2026-11-01', '2026-11-30');
    expect(s.total).toBe(40000 + 25000 + 10000 + 30000 + 5000 - 8000);
    expect(s.slices.map((x) => [x.name, x.amount])).toEqual([
      ['Food & dining', 75000],
      ['Travel', 22000],
      ['Uncategorised', 5000],
    ]);
    expect(s.slices[0].hasChildren).toBe(true);
    expect(s.slices[0].share).toBeCloseTo(75000 / 102000, 6);
    expect(s.slices.reduce((a, x) => a + x.amount, 0) + s.credits).toBe(s.total);
  });

  it('drill-down sums to the parent and keeps spending on the parent itself apart', () => {
    const b = books(txns);
    const top = spendingByCategory(b, '2026-11-01', '2026-11-30');
    const down = spendingByCategory(b, '2026-11-01', '2026-11-30', food.id);
    expect(down.total).toBe(top.slices[0].amount);
    expect(down.slices.map((x) => [x.name, x.amount, x.own ?? false])).toEqual([
      ['Food delivery', 40000, false],
      ['Eating out', 25000, false],
      ['No sub-category', 10000, true],
    ]);
    expect(down.parent?.name).toBe('Food & dining');
  });

  it('lists the transactions behind a slice, newest first, with sub-categories folded in', () => {
    const b = books([
      txn({ amount: 40000, occurred_at: at('2026-11-02'), category_id: delivery.id }),
      txn({ amount: 10000, occurred_at: at('2026-11-05'), category_id: food.id }),
      txn({ amount: 30000, occurred_at: at('2026-11-04'), category_id: travel.id }),
      txn({ amount: 5000, occurred_at: at('2026-11-06'), category_id: null }),
    ]);
    const all = rowsForCategory(b, '2026-11-01', '2026-11-30', food.id);
    expect(all.map((r) => r.date)).toEqual(['2026-11-05', '2026-11-02']);
    expect(all.reduce((a, r) => a + r.spent, 0)).toBe(spendingByCategory(b, '2026-11-01', '2026-11-30').slices.find((x) => x.id === food.id)?.amount);
    expect(rowsForCategory(b, '2026-11-01', '2026-11-30', food.id, 'only').map((r) => r.spent)).toEqual([10000]);
    expect(rowsForCategory(b, '2026-11-01', '2026-11-30', delivery.id).map((r) => r.spent)).toEqual([40000]);
    expect(rowsForCategory(b, '2026-11-01', '2026-11-30', delivery.id, 'only').map((r) => r.spent)).toEqual([40000]);
    expect(rowsForCategory(b, '2026-11-01', '2026-11-30', null).map((r) => r.spent)).toEqual([5000]);
  });

  it('puts a category whose refunds outweigh its spending in credits, so the total still reconciles', () => {
    const s = spendingByCategory(
      books([txn({ amount: 10000, category_id: travel.id }), txn({ amount: 40000, category_id: food.id }), txn({ kind: 'income', amount: 15000, category_id: travel.id })]),
      '2026-11-01',
      '2026-11-30',
    );
    expect(s.slices.map((x) => x.name)).toEqual(['Food & dining']);
    expect(s.credits).toBe(-5000);
    expect(s.total).toBe(35000);
    expect(s.positive + s.credits).toBe(s.total);
  });

  it('writes a plain summary and masks amounts through withSay', () => {
    const b = books(txns);
    const s = spendingByCategory(b, '2026-11-01', '2026-11-30');
    expect(s.summary).toBe('Food & dining was 74% of spending, ₹750 of ₹1,020.');
    expect(spendingByCategory(withSay(b, () => '₹••••'), '2026-11-01', '2026-11-30').summary).toBe('Food & dining was 74% of spending, ₹•••• of ₹••••.');
  });

  it('says so when nothing was spent', () => {
    expect(spendingByCategory(books([]), '2026-11-01', '2026-11-30').summary).toBe('Nothing spent in this period.');
  });
});

describe('periods with a month start day', () => {
  it('counts a 25th-to-24th period by its own days, not the calendar month', () => {
    const b = books([
      txn({ amount: 10000, occurred_at: at('2026-10-24'), category_id: food.id }),
      txn({ amount: 20000, occurred_at: at('2026-10-25'), category_id: food.id }),
      txn({ amount: 30000, occurred_at: at('2026-11-24'), category_id: food.id }),
      txn({ amount: 40000, occurred_at: at('2026-11-25'), category_id: food.id }),
    ]);
    const p = periodOf('2026-11-10', 25);
    expect([p.start, p.end]).toEqual(['2026-10-25', '2026-11-24']);
    expect(cashFlow(b, p.start, p.end).spent).toBe(50000);
    const series = monthlySeries(b, '2026-11-30', 25, 3);
    expect(series.points.map((x) => [x.start, x.spent])).toEqual([
      ['2026-09-25', 10000],
      ['2026-10-25', 50000],
      ['2026-11-25', 40000],
    ]);
  });
});

describe('reconciliation with the ledger on the QA fixture', () => {
  const today = '2026-11-07';
  const fx = buildFixture({ today, variant: 'student' });
  const cats = fx.rows.categories;
  const expenseIds = new Set(cats.filter((c) => c.kind === 'expense').map((c) => c.id));
  const isExp = (i: string | null) => !!i && expenseIds.has(i);
  const lines = linesByTxn(fx.rows.transaction_lines);
  const b = buildBooks({ txns: fx.rows.transactions, lines, categories: cats, modes: fx.rows.payment_modes, timeZone: TZ });

  it('matches indexSpend (what Home and the budgets use) for every period, and income for the same rows', () => {
    const index = indexSpend(fx.rows.transactions, (t) => t.occurred_at.slice(0, 10), lines, isExp, 1);
    // indexSpend above buckets by UTC date; rebuild with the app's local dates for a fair comparison.
    const local = buildBooks({ txns: fx.rows.transactions, lines, categories: cats, timeZone: TZ });
    const dateOf = new Map(local.rows.map((r) => [r.id, r.date]));
    const real = indexSpend(fx.rows.transactions, (t) => dateOf.get(t.id) ?? '', lines, isExp, 1);
    expect(index.size).toBeGreaterThan(0);
    let checked = 0;
    for (const [start, entry] of real) {
      const p = periodOf(start, 1);
      const s = spendingByCategory(b, p.start, p.end);
      const flow = cashFlow(b, p.start, p.end);
      expect(s.total).toBe(entry.total);
      expect(flow.spent).toBe(entry.total);
      // Top-level slices add back up, drill-downs add up to their parent.
      expect(s.slices.reduce((a, x) => a + x.amount, 0) + s.credits).toBe(s.total);
      for (const slice of s.slices.filter((x) => x.hasChildren).slice(0, 3)) {
        expect(spendingByCategory(b, p.start, p.end, slice.id!).total).toBe(slice.amount);
      }
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(5);
    // Income equals incomeOf summed over the same live, non-excluded rows.
    const p = periodOf(today, 1);
    const expected = fx.rows.transactions
      .filter((t) => !t.exclude_from_budget && dateOf.get(t.id) !== undefined && dateOf.get(t.id)! >= p.start && dateOf.get(t.id)! <= p.end)
      .reduce((a, t) => a + incomeOf(t, isExp), 0);
    expect(cashFlow(b, p.start, p.end).income).toBe(expected);
    // And spendParts of all transactions agrees with the books' own sum.
    const all = fx.rows.transactions.filter((t) => !t.exclude_from_budget).reduce((a, t) => a + spendParts(t, lines.get(t.id), isExp).reduce((x, y) => x + y.amount, 0), 0);
    expect(cashFlow(b, '2000-01-01', '2100-01-01').spent).toBe(all);
  });

  it('keeps Sankey inflow equal to outflow for every period', () => {
    let seen = 0;
    for (let k = 0; k < 6; k++) {
      const p = shiftPeriod(periodOf(today, 1), -k, 1);
      const f = moneyFlow(b, p.start, p.end);
      expect(f.inflow).toBe(f.outflow);
      const into = f.links.filter((l) => l.target === 'hub').reduce((a, l) => a + l.value, 0);
      const out = f.links.filter((l) => l.source === 'hub').reduce((a, l) => a + l.value, 0);
      expect(into).toBe(out);
      seen += f.links.length;
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('moneyFlow', () => {
  it('shows a surplus as left over', () => {
    const f = moneyFlow(books([
      txn({ kind: 'income', amount: 100000, category_id: allowance.id }),
      txn({ amount: 30000, category_id: food.id }),
    ]), '2026-11-01', '2026-11-30');
    expect(f.inflow).toBe(100000);
    expect(f.outflow).toBe(100000);
    expect(f.nodes.find((x) => x.id === LEFT_OVER)?.value).toBe(70000);
    expect(f.summary).toBe('₹1,000 came in, ₹300 went out and ₹700 was left over.');
  });

  it('shows a shortfall as coming from savings and conserves the total', () => {
    const f = moneyFlow(books([
      txn({ kind: 'income', amount: 20000, category_id: allowance.id }),
      txn({ amount: 50000, category_id: food.id }),
      txn({ amount: 10000, category_id: travel.id }),
    ]), '2026-11-01', '2026-11-30');
    expect(f.nodes.find((x) => x.id === FROM_SAVINGS)?.value).toBe(40000);
    expect(f.inflow).toBe(60000);
    expect(f.outflow).toBe(60000);
  });

  it('folds the tail of many destinations into "Everything else" without losing money', () => {
    const many = Array.from({ length: 10 }, (_, i) => cat({ name: `Cat ${i}` }));
    const b = buildBooks({
      txns: [
        txn({ kind: 'income', amount: 1_000_000, category_id: allowance.id }),
        ...many.map((c, i) => txn({ amount: (i + 1) * 1000, category_id: c.id })),
      ],
      lines: new Map(),
      categories: [...categories, ...many],
      timeZone: TZ,
    });
    const f = moneyFlow(b, '2026-11-01', '2026-11-30');
    const targets = f.nodes.filter((x) => x.column === 2);
    expect(targets.length).toBeLessThanOrEqual(8);
    expect(f.inflow).toBe(f.outflow);
  });

  it('says plainly when nothing moved', () => {
    expect(moneyFlow(books([]), '2026-11-01', '2026-11-30').summary).toBe('No money moved in this period.');
  });
});

describe('cashFlow', () => {
  it('computes net and savings rate', () => {
    const c = cashFlow(books([txn({ kind: 'income', amount: 100000, category_id: allowance.id }), txn({ amount: 40000, category_id: food.id })]), '2026-11-01', '2026-11-30');
    expect(c).toMatchObject({ income: 100000, spent: 40000, net: 60000, savingsRate: 0.6 });
    expect(c.summary).toBe('₹1,000 came in and ₹400 went out, so ₹600 was left, 60% of income.');
  });
  it('has no savings rate without income', () => {
    const c = cashFlow(books([txn({ amount: 40000, category_id: food.id })]), '2026-11-01', '2026-11-30');
    expect(c.savingsRate).toBeNull();
    expect(c.summary).toBe('₹400 went out and no income came in.');
  });
  it('treats a refund as less spending, not income', () => {
    const c = cashFlow(books([txn({ amount: 40000, category_id: food.id }), txn({ kind: 'income', amount: 10000, category_id: food.id })]), '2026-11-01', '2026-11-30');
    expect(c.income).toBe(0);
    expect(c.spent).toBe(30000);
  });
});

describe('monthlySeries', () => {
  it('stacks the biggest categories, keeps the rest as other, and averages finished months', () => {
    const b = books([
      txn({ amount: 30000, occurred_at: at('2026-09-10'), category_id: food.id }),
      txn({ amount: 50000, occurred_at: at('2026-10-10'), category_id: food.id }),
      txn({ amount: 20000, occurred_at: at('2026-10-11'), category_id: travel.id }),
      txn({ amount: 99000, occurred_at: at('2026-11-05'), category_id: travel.id }),
    ]);
    const s = monthlySeries(b, '2026-11-07', 1, 3);
    expect(s.points.map((p) => p.spent)).toEqual([30000, 70000, 99000]);
    expect(s.points[2].partial).toBe(true);
    expect(s.average).toBe(50000); // September and October only: November is still running
    expect(s.averageOver).toBe(2);
    for (const p of s.points) expect(p.stack.reduce((a, x) => a + x.amount, 0)).toBe(Math.max(0, p.spent));
    expect(s.points[0].stack.at(-1)?.id).toBe(OTHER);
  });

  it('averages the running month when it is the only one with data', () => {
    const s = monthlySeries(books([txn({ amount: 12345, category_id: food.id })]), '2026-11-07', 1, 6);
    expect(s.withData).toBe(1);
    expect(s.average).toBe(12345);
  });

  it('builds calendar years for the year in review', () => {
    const s = calendarYearSeries(books([txn({ amount: 1000, occurred_at: at('2026-03-05'), category_id: food.id })]), 2026, '2026-11-07');
    expect(s.points).toHaveLength(12);
    expect(s.points[2].spent).toBe(1000);
    expect(s.points[10].partial).toBe(true);
  });
});

describe('comparePeriods', () => {
  // Three earlier months with ₹1,000 of food each by day 7, and ₹3,000 of food so far this month.
  const prior = (m: string) => txn({ amount: 100000, occurred_at: at(`2026-${m}-03`), category_id: delivery.id });
  const b = books([
    prior('08'), prior('09'), prior('10'),
    txn({ amount: 300000, occurred_at: at('2026-11-03'), category_id: delivery.id }),
    txn({ amount: 50000, occurred_at: at('2026-10-20'), category_id: travel.id }), // after day 7: not in the usual
  ]);
  const p = periodOf('2026-11-07', 1);

  it('compares day-for-day with the average of earlier months', () => {
    const c = comparePeriods(b, p, '2026-11-07', 1);
    expect(c.days).toBe(7);
    expect(c.periodsUsed).toBe(3);
    expect(c.reliable).toBe(true);
    expect(c.current).toBe(300000);
    expect(c.usual).toBe(100000);
    expect(c.largest?.name).toBe('Food & dining');
    expect(c.largest?.delta).toBe(200000);
    expect(c.summary).toBe('Food & dining is ₹2,000 over your usual.');
    expect(homeInsight(b, p, '2026-11-07', 1)?.text).toBe(c.summary);
  });

  it('says nothing when there are fewer than two earlier months', () => {
    const only = books([txn({ amount: 100000, occurred_at: at('2026-10-03'), category_id: food.id }), txn({ amount: 300000, occurred_at: at('2026-11-03'), category_id: food.id })]);
    const c = comparePeriods(only, p, '2026-11-07', 1);
    expect(c.reliable).toBe(false);
    expect(c.largest).toBeNull();
    expect(homeInsight(only, p, '2026-11-07', 1)).toBeNull();
  });

  it('ignores a change too small to mention', () => {
    const quiet = books([prior('08'), prior('09'), prior('10'), txn({ amount: 100000 + 15000, occurred_at: at('2026-11-03'), category_id: delivery.id })]);
    const c = comparePeriods(quiet, p, '2026-11-07', 1);
    expect(c.largest).toBeNull();
    expect(c.summary).toBe('Spending is in line with your usual.');
  });

  it('is not fooled by a month that started before the data did', () => {
    const c = comparePeriods(books([txn({ amount: 10000, occurred_at: at('2026-11-03'), category_id: food.id })]), p, '2026-11-07', 1);
    expect(c.periodsUsed).toBe(0);
  });
});

describe('heatmap and weekday pattern', () => {
  it('levels days by quartile of the days with spending and finds the busiest day', () => {
    const amounts = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 90000];
    const b = books(amounts.map((a, i) => txn({ amount: a, occurred_at: at(`2026-11-0${i + 1}`), category_id: food.id })));
    const h = heatmap(b, '2026-11-01', '2026-11-10');
    expect(h.days).toHaveLength(10);
    expect(h.activeDays).toBe(8);
    expect(h.busiest?.date).toBe('2026-11-08');
    expect(h.days[9].level).toBe(0);
    expect(h.days[7].level).toBe(4);
    expect(h.days[0].level).toBe(1);
    expect(h.total).toBe(amounts.reduce((a, x) => a + x, 0));
  });

  it('averages by weekday over the days that exist, and buckets by time of day in IST', () => {
    // 2026-11-02 is a Monday. 07:30 IST = 02:00Z (morning); 22:00 IST = 16:30Z (night).
    const rows: Transaction[] = [];
    for (let d = 2; d <= 15; d++) {
      const date = `2026-11-${String(d).padStart(2, '0')}`;
      rows.push(txn({ amount: 5000, occurred_at: at(date, '02:00:00'), category_id: food.id }));
      if (d % 7 === 0) rows.push(txn({ amount: 40000, occurred_at: at(date, '16:30:00'), category_id: food.id })); // Saturdays at night
    }
    const w = weekdayPattern(books(rows), '2026-11-02', '2026-11-15');
    expect(w.weekdays.map((x) => x.days)).toEqual([2, 2, 2, 2, 2, 2, 2]);
    expect(w.busiestWeekday?.name).toBe('Saturday');
    expect(w.busiestWeekday?.average).toBe(5000 + 40000);
    expect(w.times.find((t) => t.id === 'morning')?.count).toBe(14);
    expect(w.times.find((t) => t.id === 'night')?.total).toBe(80000);
    expect(w.busiestTime?.id).toBe('night');
  });

  it('declines to find a pattern in a thin window', () => {
    const w = weekdayPattern(books([txn({ amount: 5000, category_id: food.id })]), '2026-11-01', '2026-11-07');
    expect(w.busiestWeekday).toBeNull();
    expect(w.summary).toBe('Needs a couple of weeks of spending to show a pattern.');
  });
});

describe('topPayees and byMode', () => {
  const upi = { id: 'm-upi', user_id: 'u', deleted_at: null, key: 'upi' as const, name: 'UPI', icon: 'qr-code', archived: false, position: 0 };
  const cash = { id: 'm-cash', user_id: 'u', deleted_at: null, key: 'cash' as const, name: 'Cash', icon: 'money', archived: false, position: 1 };
  const b = buildBooks({
    txns: [
      txn({ amount: 25000, payee: 'Swiggy', category_id: delivery.id, mode_id: upi.id }),
      txn({ amount: 30000, payee: 'Swiggy 88123', category_id: delivery.id, mode_id: upi.id }),
      txn({ amount: 10000, payee: 'Chai Point', category_id: eating.id, mode_id: cash.id }),
      txn({ amount: 7000, payee: null, category_id: eating.id, mode_id: null }),
      txn({ kind: 'income', amount: 5000, payee: 'Swiggy', category_id: delivery.id, mode_id: upi.id }), // refund nets the payee
    ],
    lines: new Map(),
    categories,
    modes: [upi, cash],
    timeZone: TZ,
  });

  it('groups payees by their key, ranks by amount and reports unnamed spending apart', () => {
    const t = topPayees(b, '2026-11-01', '2026-11-30');
    expect(t.items.map((x) => [x.name, x.amount, x.count])).toEqual([['Swiggy', 50000, 2], ['Chai Point', 10000, 1]]);
    expect(t.unnamed).toBe(7000);
    expect(t.total).toBe(67000);
    expect(t.items[0].categoryId).toBe(food.id);
    expect(t.summary).toBe('Swiggy took the most, ₹500 over 2 payments.');
  });

  it('splits by payment mode with a "No mode" bucket', () => {
    const m = byMode(b, '2026-11-01', '2026-11-30');
    expect(m.items.map((x) => [x.name, x.amount])).toEqual([['UPI', 50000], ['Cash', 10000], ['No mode', 7000]]);
    expect(m.items.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1, 6);
    expect(m.total).toBe(67000);
  });
});

describe('forecastReport', () => {
  const rows = [
    txn({ amount: 100000, occurred_at: at('2026-11-01'), category_id: food.id, recurring_id: 'rent' }),
    txn({ amount: 20000, occurred_at: at('2026-11-02'), category_id: food.id }),
    txn({ amount: 20000, occurred_at: at('2026-11-04'), category_id: food.id }),
    txn({ amount: 20000, occurred_at: at('2026-11-07'), category_id: food.id }),
  ];
  const p = periodOf('2026-11-07', 1);

  it('projects from the everyday rate, keeping bills out of it, and plots the running total', () => {
    const f = forecastReport(books(rows), p, '2026-11-07', { limit: 400000, reserved: 50000 });
    expect(f.spent).toBe(160000);
    expect(f.fixedSpent).toBe(100000);
    expect(f.forecast.dailyRate).toBe(Math.round(60000 / 7));
    expect(f.forecast.projected).toBe(160000 + f.forecast.dailyRate * 23 + 50000);
    expect(f.forecast.reliable).toBe(true);
    expect(f.actual).toHaveLength(7);
    expect(f.actual[6].cumulative).toBe(160000);
    expect(f.actual[0].cumulative).toBe(100000);
    expect(f.projection.map((x) => x.date)).toEqual(['2026-11-07', '2026-11-30']);
    expect(f.summary).toContain('At this pace');
  });

  it('declines to forecast early in the month', () => {
    const f = forecastReport(books(rows.slice(0, 2)), p, '2026-11-03');
    expect(f.forecast.reliable).toBe(false);
    expect(f.projection).toEqual([]);
    expect(f.summary).toContain('Needs about five days');
  });
});

describe('subscriptions per year', () => {
  const rec = (over: Partial<Recurring>): Recurring => ({
    id: id(), user_id: 'u', deleted_at: null, kind: 'subscription', name: 'X', amount: 10000, currency: 'INR', account_id: null, to_account_id: null,
    category_id: null, payee_id: null, mode_id: null, freq: 'monthly', interval: 1, anchor_date: '2026-01-01', day_rule: 'same',
    next_due: '2026-12-01', ends_on: null, auto_post: false, remind_days: 1, trial_ends_on: null, status: 'active', loan_id: null,
    price_history: [], note: null, ...over,
  });

  it('annualises each schedule', () => {
    expect(annualCost({ amount: 11900, freq: 'monthly', interval: 1 })).toBe(142800);
    expect(annualCost({ amount: 1000, freq: 'weekly', interval: 2 })).toBe(26000);
    expect(annualCost({ amount: 49900, freq: 'yearly', interval: 1 })).toBe(49900);
    expect(annualCost({ amount: 30000, freq: 'monthly', interval: 3 })).toBe(120000);
    expect(annualCost({ amount: 100, freq: 'daily', interval: 1 })).toBe(36500);
  });

  it('counts active subscriptions only, costliest first', () => {
    const s = subscriptionsPerYear(
      [
        rec({ name: 'Netflix', amount: 19900 }),
        rec({ name: 'Spotify', amount: 11900 }),
        rec({ name: 'Old gym', amount: 99900, status: 'cancelled' }),
        rec({ name: 'Rent', kind: 'bill', amount: 800000 }),
        rec({ name: 'Gone', deleted_at: '2026-11-01T00:00:00Z' }),
      ],
      (m) => `₹${m / 100}`,
    );
    expect(s.items.map((i) => i.name)).toEqual(['Netflix', 'Spotify']);
    expect(s.perYear).toBe(19900 * 12 + 11900 * 12);
    expect(s.perMonth).toBe(31800);
    expect(s.summary).toBe('2 subscriptions cost ₹3816 a year, ₹318 a month.');
  });
});

describe('groupReport', () => {
  it('counts a trip on its own terms, excluded rows included', () => {
    const g = 'goa';
    const b = books([
      txn({ amount: 90000, my_share: 30000, group_id: g, occurred_at: at('2026-10-13'), category_id: eating.id }),
      txn({ amount: 60000, group_id: g, occurred_at: at('2026-10-14'), category_id: travel.id, exclude_from_budget: true }),
      txn({ amount: 99999, group_id: 'other', occurred_at: at('2026-10-14'), category_id: travel.id }),
    ]);
    const r = groupReport(b, g, 'Goa trip');
    expect(r.count).toBe(2);
    expect(r.mine).toBe(90000);
    expect(r.group).toBe(150000);
    expect(r.days).toBe(2);
    expect(r.perDay).toBe(45000);
    expect(r.byCategory.map((x) => x.name)).toEqual(['Travel', 'Food & dining']);
    expect(r.summary).toBe('Goa trip cost you ₹900 of ₹1,500 the group spent, about ₹450 a day over 2 days.');
  });
});

describe('recap and year in review', () => {
  const b = books([
    txn({ kind: 'income', amount: 1_500_000, occurred_at: at('2026-10-01'), category_id: allowance.id }),
    txn({ amount: 400_000, occurred_at: at('2026-10-05'), category_id: food.id, payee: 'Swiggy' }),
    txn({ amount: 100_000, occurred_at: at('2026-10-20'), category_id: travel.id }),
    txn({ amount: 300_000, occurred_at: at('2026-09-05'), category_id: food.id }),
  ]);

  it('summarises a finished period', () => {
    const p = periodOf('2026-10-15', 1);
    const r = recap(b, p, '2026-11-01', 1);
    expect(r.spent).toBe(500_000);
    expect(r.income).toBe(1_500_000);
    expect(r.savingsRate).toBeCloseTo(2 / 3, 6);
    expect(r.previousSpent).toBe(300_000);
    expect(r.categories[0].name).toBe('Food & dining');
    expect(r.busiest?.date).toBe('2026-10-05');
    expect(r.topPayee?.name).toBe('Swiggy');
    expect(r.summary).toBe('You spent ₹5,000 in October. Food & dining took the most. You kept 67% of what came in.');
  });

  it('reviews a year', () => {
    const y = yearReview(b, 2026, '2026-11-07');
    expect(y.spent).toBe(800_000);
    expect(y.highestMonth?.month).toBe('2026-10');
    expect(y.months.points).toHaveLength(12);
    expect(y.categories[0].name).toBe('Food & dining');
    expect(y.summary).toBe('You spent ₹8,000 in 2026, most of it on Food & dining.');
  });
});
