import { beforeEach, describe, expect, it } from 'vitest';
import type { Budget, BudgetOverride, Category } from '@core/types.ts';
import { localDateOf, periodOf, shiftPeriod } from '@core/dates.ts';
import { budgetFor, evaluateBudgets, indexSpend, roundToUnit, type SpendIndex } from '@core/budget.ts';
import { linesByTxn, spendParts } from '@core/ledger.ts';
import { addBudgets, clearOverride, deleteBudget, saveBudget } from '@/features/budgets/data';
import { paceLine } from '@/features/budgets/words';
import { buildMonthView } from '@/features/home/derive';
import { emptyRows, useDB } from '@/data/store';
import { buildFixture, summarize } from '../scripts/qa/fixture.mjs';

const R = (n: number) => n * 100;
const NOV = periodOf('2026-11-15', 1);

const cat = (id: string, over: Partial<Category> = {}): Category => ({
  id, user_id: 'u', deleted_at: null, parent_id: null, name: id, kind: 'expense', icon: 'x', color: 'gray', budget_type: 'flexible',
  system_key: null, archived: false, position: 0, ...over,
});
const live = () => useDB.getState().rows;
const budgetsOf = (categoryId: string | null) => Object.values(live().budgets).filter((b) => !b.deleted_at && b.category_id === categoryId);
const limitIn = (categoryId: string | null, period: ReturnType<typeof periodOf>) =>
  budgetFor(Object.values(live().budgets), Object.values(live().budget_overrides), categoryId, period)?.limit;

beforeEach(() => {
  const rows = emptyRows();
  rows.categories = { food: cat('food'), fun: cat('fun') };
  useDB.setState({ userId: 'u', rows, outbox: [] });
});

function seedOverall(over: Partial<Budget> = {}) {
  const b: Budget = { id: 'b-all', user_id: 'u', deleted_at: null, category_id: null, amount: R(20000), rollover: false, starts_on: '2026-07-10', ...over };
  useDB.setState((s) => ({ rows: { ...s.rows, budgets: { ...s.rows.budgets, [b.id]: b } } }));
  return b;
}

describe('saveBudget', () => {
  it('creates a budget from the current period with every column filled', () => {
    saveBudget({ categoryId: 'food', amount: R(6000), rollover: true, type: 'non_monthly', period: NOV, startDay: 1 });
    const [b] = budgetsOf('food');
    expect(b).toMatchObject({ user_id: 'u', category_id: 'food', amount: R(6000), rollover: true, starts_on: '2026-11-01', deleted_at: null });
    expect(typeof b.id).toBe('string');
    expect(live().categories.food.budget_type).toBe('non_monthly');
    expect(useDB.getState().outbox.length).toBeGreaterThan(0);
  });

  it('"from now on" pins the closed months, so only the current period and later change', () => {
    seedOverall();
    saveBudget({ categoryId: null, amount: R(25000), rollover: false, period: NOV, startDay: 1, scope: 'from-now' });
    expect(budgetsOf(null)[0].amount).toBe(R(25000));
    expect(limitIn(null, NOV)).toBe(R(25000));
    expect(limitIn(null, shiftPeriod(NOV, 1, 1))).toBe(R(25000));
    for (const back of [1, 2, 3, 4]) expect(limitIn(null, shiftPeriod(NOV, -back, 1)), `${back} back`).toBe(R(20000));
    // July (the budget's first period) is pinned too.
    expect(limitIn(null, periodOf('2026-07-10', 1))).toBe(R(20000));
  });

  it('"this month only" writes one override and leaves the standing amount and the past alone', () => {
    seedOverall();
    saveBudget({ categoryId: null, amount: R(30000), rollover: false, period: NOV, startDay: 1, scope: 'this-period' });
    const overrides = Object.values(live().budget_overrides);
    expect(overrides).toHaveLength(1);
    expect(overrides[0]).toMatchObject({ budget_id: 'b-all', period_start: '2026-11-01', amount: R(30000) });
    expect(budgetsOf(null)[0].amount).toBe(R(20000));
    expect(limitIn(null, NOV)).toBe(R(30000));
    expect(limitIn(null, shiftPeriod(NOV, 1, 1))).toBe(R(20000));
    expect(limitIn(null, shiftPeriod(NOV, -1, 1))).toBe(R(20000));
  });

  it('changing the one-month amount again edits that override rather than adding another', () => {
    seedOverall();
    saveBudget({ categoryId: null, amount: R(30000), rollover: false, period: NOV, startDay: 1, scope: 'this-period' });
    saveBudget({ categoryId: null, amount: R(18000), rollover: false, period: NOV, startDay: 1, scope: 'this-period' });
    expect(Object.values(live().budget_overrides).filter((o) => !o.deleted_at)).toHaveLength(1);
    expect(limitIn(null, NOV)).toBe(R(18000));
  });

  it('a later "from now on" replaces a one-month override of the same period', () => {
    seedOverall();
    saveBudget({ categoryId: null, amount: R(30000), rollover: false, period: NOV, startDay: 1, scope: 'this-period' });
    saveBudget({ categoryId: null, amount: R(26000), rollover: false, period: NOV, startDay: 1, scope: 'from-now' });
    expect(limitIn(null, NOV)).toBe(R(26000));
    const oct = limitIn(null, shiftPeriod(NOV, -1, 1));
    expect(oct).toBe(R(20000));
  });

  it('putting the standing amount back for a month drops its override', () => {
    seedOverall();
    saveBudget({ categoryId: null, amount: R(30000), rollover: false, period: NOV, startDay: 1, scope: 'this-period' });
    saveBudget({ categoryId: null, amount: R(20000), rollover: false, period: NOV, startDay: 1, scope: 'this-period' });
    expect(limitIn(null, NOV)).toBe(R(20000));
    expect(Object.values(live().budget_overrides).filter((o) => !o.deleted_at)).toHaveLength(0);
  });

  it('Undo puts every row back exactly', () => {
    seedOverall();
    const saved = saveBudget({ categoryId: null, amount: R(25000), rollover: true, period: NOV, startDay: 1 });
    expect(limitIn(null, NOV)).toBe(R(25000));
    saved.undo();
    expect(limitIn(null, NOV)).toBe(R(20000));
    expect(budgetsOf(null)[0].rollover).toBe(false);
    expect(Object.values(live().budget_overrides).filter((o) => !o.deleted_at)).toHaveLength(0);
    const b = budgetsOf(null)[0];
    expect([b.amount, b.rollover, b.starts_on]).toEqual([R(20000), false, '2026-07-10']);
  });

  it('Undo of a new budget removes it', () => {
    const saved = saveBudget({ categoryId: 'fun', amount: R(500), rollover: false, period: NOV, startDay: 1 });
    expect(budgetsOf('fun')).toHaveLength(1);
    saved.undo();
    expect(budgetsOf('fun')).toHaveLength(0);
  });

  it('a custom month start day pins the right periods', () => {
    seedOverall({ starts_on: '2026-08-26' });
    const p = periodOf('2026-11-30', 25); // 25 Nov – 24 Dec
    saveBudget({ categoryId: null, amount: R(22000), rollover: false, period: p, startDay: 25, scope: 'from-now' });
    expect(limitIn(null, p)).toBe(R(22000));
    expect(limitIn(null, shiftPeriod(p, -1, 25))).toBe(R(20000));
    expect(limitIn(null, shiftPeriod(p, -3, 25))).toBe(R(20000)); // 25 Aug – 24 Sep holds the 26th
  });
});

describe('clear, delete, add', () => {
  it('clearOverride returns a period to the standing amount and can be undone', () => {
    seedOverall();
    saveBudget({ categoryId: null, amount: R(30000), rollover: false, period: NOV, startDay: 1, scope: 'this-period' });
    const saved = clearOverride('b-all', NOV.start)!;
    expect(limitIn(null, NOV)).toBe(R(20000));
    saved.undo();
    expect(limitIn(null, NOV)).toBe(R(30000));
    expect(clearOverride('b-all', '2020-01-01')).toBeNull();
  });

  it('deleting is soft, takes the overrides along and Undo brings them back', () => {
    seedOverall();
    saveBudget({ categoryId: null, amount: R(30000), rollover: false, period: NOV, startDay: 1, scope: 'this-period' });
    const saved = deleteBudget('b-all')!;
    expect(live().budgets['b-all'].deleted_at).toBeTruthy();
    expect(Object.values(live().budget_overrides).every((o) => o.deleted_at)).toBe(true);
    expect(limitIn(null, NOV)).toBeUndefined();
    saved.undo();
    expect(limitIn(null, NOV)).toBe(R(30000));
    expect(deleteBudget('nope')).toBeNull();
  });

  it('addBudgets writes the confirmed lines once and skips categories that already have one', () => {
    seedOverall();
    saveBudget({ categoryId: 'food', amount: R(6000), rollover: false, period: NOV, startDay: 1 });
    const out = addBudgets(
      [
        { categoryId: null, amount: R(99999) }, // overall exists
        { categoryId: 'food', amount: R(1) }, // food exists
        { categoryId: 'fun', amount: R(900) },
        { categoryId: 'fun', amount: R(100) }, // duplicate in the same batch
        { categoryId: 'rent', amount: 0 }, // nothing to budget
      ],
      NOV,
    );
    expect(out.count).toBe(1);
    expect(budgetsOf('fun')).toHaveLength(1);
    expect(budgetsOf('fun')[0].amount).toBe(R(900));
    expect(budgetsOf('food')[0].amount).toBe(R(6000));
    out.undo();
    expect(budgetsOf('fun')).toHaveLength(0);
  });
});

describe('status wording', () => {
  const base = { available: R(1000), left: 0, pace: null as null | { day: number; days: number; fraction: number; expected: number } };
  it('says how far from the pace line, or how much is left or over', () => {
    const pace = { day: 15, days: 30, fraction: 0.5, expected: R(500) };
    expect(paceLine({ ...base, status: 'under', spent: R(300), left: R(700), pace })).toEqual({ kind: 'below', amount: R(200) });
    expect(paceLine({ ...base, status: 'close', spent: R(650), left: R(350), pace })).toEqual({ kind: 'above', amount: R(150) });
    expect(paceLine({ ...base, status: 'over', spent: R(1200), left: -R(200), pace })).toEqual({ kind: 'over', amount: R(200) });
    // Close only because it passed 80%, though still below pace: say what is left.
    expect(paceLine({ ...base, status: 'close', spent: R(820), left: R(180), pace: { ...pace, expected: R(900) } })).toEqual({ kind: 'left', amount: R(180) });
    // Not paced (fixed): what is left.
    expect(paceLine({ ...base, status: 'under', spent: R(300), left: R(700) })).toEqual({ kind: 'left', amount: R(700) });
  });
});

// Home's numbers against the ledger rules, on the QA fixture (about 640 transactions).
describe('Home reconciles with the ledger', () => {
  function reference(rows: ReturnType<typeof buildFixture>['rows'], period: { start: string; end: string }, tz: string) {
    // usePeriodSummary, verbatim: my share, refunds net, excluded rows skipped.
    const catIds = new Set(rows.categories.filter((c: Category) => c.kind === 'expense').map((c: Category) => c.id));
    const isExp = (id: string | null) => !!id && catIds.has(id);
    const lines = linesByTxn(rows.transaction_lines);
    let spent = 0;
    for (const t of rows.transactions) {
      if (t.deleted_at || t.exclude_from_budget) continue;
      const d = localDateOf(t.occurred_at, tz);
      if (d < period.start || d > period.end) continue;
      for (const part of spendParts(t, lines.get(t.id), isExp)) spent += part.amount;
    }
    return spent;
  }

  function home(todayOrFx: string | ReturnType<typeof buildFixture>, startDay: number, offset = 0) {
    const fx = typeof todayOrFx === 'string' ? buildFixture({ today: todayOrFx, variant: 'student' }) : todayOrFx;
    const tz = fx.profile.timezone as string;
    const rows = fx.rows;
    const catIds = new Set(rows.categories.filter((c: Category) => c.kind === 'expense').map((c: Category) => c.id));
    const isExp = (id: string | null) => !!id && catIds.has(id);
    const txns = rows.transactions.filter((t: { deleted_at: string | null }) => !t.deleted_at);
    const index: SpendIndex = indexSpend(txns, (t) => localDateOf(t.occurred_at, tz), linesByTxn(rows.transaction_lines), isExp, startDay);
    const date = fx.now.date as string;
    const period = offset ? shiftPeriod(periodOf(date, startDay), offset, startDay) : periodOf(date, startDay);
    const set = evaluateBudgets({ budgets: rows.budgets, overrides: rows.budget_overrides, categories: rows.categories, index, period, today: date, startDay });
    const view = buildMonthView({ set, entry: index.get(period.start), period, today: date, reserved: 0, plannedGoals: 0, parentOf: new Map(rows.categories.map((c: Category) => [c.id, c.parent_id])) });
    return { view, period, ref: reference(rows, period, tz), fx };
  }

  it('the spent total equals the ledger sum for every start day and for February and a year boundary', () => {
    for (const today of ['2026-11-04T14:30', '2026-11-24T14:30', '2026-12-31T10:00', '2027-01-03T10:00', '2027-02-27T10:00', '2027-03-01T10:00']) {
      const fx = buildFixture({ today, variant: 'student' });
      for (const startDay of [1, 5, 25, 28]) {
        const { view, ref, period } = home(fx, startDay);
        expect(view.spent, `${today} day ${startDay} ${period.start}`).toBe(ref);
      }
    }
  });

  it('closed months reconcile too', () => {
    for (const offset of [-1, -2, -3]) {
      const { view, ref } = home('2026-11-24T14:30', 1, offset);
      expect(view.spent).toBe(ref);
      expect(view.current).toBe(false);
      expect(view.safeToday).toBeNull();
      expect(view.forecast).toBeNull();
    }
  });

  it('matches the fixture summary for 2026-11-04, and the hero rounds to the nearest rupee', () => {
    const { view, fx } = home('2026-11-04T14:30', 1);
    const sum = summarize(fx);
    expect(view.spent).toBe(sum.spent);
    expect(view.spent).toBe(285979); // ₹2,859.79
    // The old hero showed ₹2,859 (<Amount fraction="never"> drops the paise); it must read ₹2,860.
    expect(roundToUnit(view.spent)).toBe(286000);
    expect(view.limit).toBe(sum.budget);
    expect(view.vsPlan).toBe(sum.underPlanBy);
    expect(view.status).toBe('under');
  });

  it('safe to spend and forecast follow the budget (mid month)', () => {
    const { view } = home('2026-11-24T14:30', 1);
    expect(view.current).toBe(true);
    expect(view.daysLeft).toBe(7);
    // (limit − spent − bills) ÷ 7 days, floored; bills come in as `reserved`, here 0.
    expect(view.safeToday).toBe(Math.floor(((view.available ?? 0) - view.spent) / 7));
    expect(view.forecast?.reliable).toBe(true);
  });

  it('without a budget the hero degrades to the total alone', () => {
    const fx = buildFixture({ today: '2026-11-24T14:30', variant: 'student' });
    const set = evaluateBudgets({ budgets: [], overrides: [] as BudgetOverride[], categories: fx.rows.categories, index: new Map(), period: NOV, today: '2026-11-24', startDay: 1 });
    const view = buildMonthView({ set, entry: undefined, period: NOV, today: '2026-11-24', reserved: 0, plannedGoals: 0, parentOf: new Map() });
    expect(view).toMatchObject({ limit: null, available: null, status: 'none', safeToday: null, forecast: null, spent: 0 });
  });
});
