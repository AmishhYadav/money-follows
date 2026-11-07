// Budgets: the limit that applies to a period, how much of it is gone, where spending should be
// by today, what is safe to spend, where the month will end, and when to alert. Pure and
// dependency-free: `today` is always passed in, money is integer paise, and the spending itself
// comes from `ledger.ts` (`spendParts`), so Home, Activity and the Claude connector agree.
//
// How a budget works
// - One row per category (category_id null = the overall monthly limit). It applies to every
//   period from the one holding `starts_on` onward, until it is deleted.
// - An override changes one period's amount and nothing else. Changing the standing amount "from
//   now on" pins the old amount onto the closed periods first (`pinsForChange`), so a closed month
//   never changes under you.
// - Rollover: what was left (or overspent) in each earlier period carries into the next one.
//   Each period's carry is computed once, in order, so nothing is counted twice.
// - A category budget covers the category and its sub-categories.
// - Spending is your share; refunds net their category; transfers never count (ledger.ts).

import type { Budget, BudgetOverride, BudgetType, Category, LocalDate, Minor, Transaction, TransactionLine } from './types.ts';
import { diffDays, periodDays, periodOf, shiftPeriod, type Period } from './dates.ts';
import { spendParts } from './ledger.ts';
import { minorFactor, roundMinor } from './money.ts';

type Live = { deleted_at: string | null };
const isLive = (r: Live) => !r.deleted_at;

// ─── which budget applies ───────────────────────────────────────────────────

export interface BudgetLimit {
  budget: Budget;
  /** The standing amount. */
  base: Minor;
  /** What applies to this period: the override when there is one, else the standing amount. */
  limit: Minor;
  override: BudgetOverride | null;
}

/** The overrides of one budget, by the period they change. */
function overrideMap(overrides: Iterable<BudgetOverride>, budgetId: string): Map<LocalDate, BudgetOverride> {
  const out = new Map<LocalDate, BudgetOverride>();
  for (const o of overrides) if (isLive(o) && o.budget_id === budgetId) out.set(o.period_start, o);
  return out;
}

/**
 * The budget for `categoryId` (null = the overall limit) in `period`, or null when there is none
 * yet (it starts later, or was never set). An override for exactly this period wins.
 */
export function budgetFor(
  budgets: Iterable<Budget>,
  overrides: Iterable<BudgetOverride>,
  categoryId: string | null,
  period: Period,
): BudgetLimit | null {
  let found: Budget | null = null;
  for (const b of budgets) {
    if (!isLive(b) || b.category_id !== categoryId || b.starts_on > period.end) continue;
    if (!found || b.starts_on < found.starts_on) found = b;
  }
  if (!found) return null;
  let override: BudgetOverride | null = null;
  for (const o of overrides) {
    if (isLive(o) && o.budget_id === found.id && o.period_start === period.start) override = o;
  }
  return { budget: found, base: found.amount, limit: override ? override.amount : found.amount, override };
}

// ─── pacing, status ─────────────────────────────────────────────────────────

export interface Pace {
  /** Days of the period gone, today included (0 before it starts). */
  day: number;
  days: number;
  /** Share of the period gone, 0–1. */
  fraction: number;
  /** Where spending should be by today if it were even. */
  expected: Minor;
}

/** The "expected by today" line. Today counts as gone, so day 1 already expects 1/N of the limit. */
export function pace(limit: Minor, period: Period, today: LocalDate): Pace {
  const days = periodDays(period);
  const day = Math.min(days, Math.max(0, diffDays(period.start, today) + 1));
  return { day, days, fraction: day / days, expected: roundMinor((limit * day) / days) };
}

export type Status = 'under' | 'close' | 'over';
export const STATUS_WORD: Record<Status, string> = { under: 'Under', close: 'Close', over: 'Over' };

/**
 * Over: more than the limit. Close: at 80% of it or more, or ahead of the pace line. Otherwise
 * under. Pass `null` for pace when spending isn't paced (fixed and non-monthly budgets).
 */
export function statusOf(spent: Minor, limit: Minor, paceInfo: Pace | null): { status: Status; word: string } {
  let status: Status;
  if (limit <= 0) status = spent > 0 ? 'over' : 'under';
  else if (spent > limit) status = 'over';
  else if (spent * 5 >= limit * 4 || (paceInfo !== null && spent > paceInfo.expected)) status = 'close';
  else status = 'under';
  return { status, word: STATUS_WORD[status] };
}

// ─── safe to spend, forecast ────────────────────────────────────────────────

/**
 * What you can spend each remaining day: (limit − spent − bills still to pay − planned goal
 * savings) ÷ days left, floored at 0 and at whole paise. `daysLeft` counts today; with none left
 * (a closed period) nothing is safe to plan.
 */
export function safeToSpend(i: { limit: Minor; spent: Minor; reserved: Minor; plannedGoals: Minor; daysLeft: number }): Minor {
  if (i.daysLeft <= 0) return 0;
  const left = i.limit - i.spent - i.reserved - i.plannedGoals;
  return left <= 0 ? 0 : Math.floor(left / i.daysLeft);
}

/** A forecast needs about a week of spending before it means anything. */
export const MIN_FORECAST_DAYS = 5;

export interface Forecast {
  /** Where the period ends if spending carries on at today's pace and the bills get paid. */
  projected: Minor;
  /** Everyday spending per day so far (bills already paid are left out of the rate). */
  dailyRate: Minor;
  /** False when there are too few days of data (or the period hasn't started). */
  reliable: boolean;
  /** Projected minus the limit: positive = over, negative = under; null without a limit. */
  overBy: Minor | null;
}

/**
 * End-of-period forecast: what is spent, plus everyday spending at the pace so far for the days
 * still ahead, plus the bills still due (`reserved`). `fixedSpent` is the part of `spent` that was
 * bills and other recurring payments: it is kept out of the daily rate so a rent paid on day 1
 * doesn't make the whole month look expensive.
 */
export function forecastMonthEnd(i: {
  spent: Minor;
  fixedSpent?: Minor;
  reserved?: Minor;
  limit?: Minor | null;
  period: Period;
  today: LocalDate;
}): Forecast {
  const reserved = i.reserved ?? 0;
  const p = pace(0, i.period, i.today);
  const limit = i.limit ?? null;
  if (p.day >= p.days || i.today > i.period.end) {
    // Last day or closed: nothing ahead except bills still unpaid on the last day.
    const projected = i.spent + (i.today > i.period.end ? 0 : reserved);
    return { projected, dailyRate: 0, reliable: p.day > 0, overBy: limit === null ? null : projected - limit };
  }
  if (p.day === 0) {
    const projected = i.spent + reserved;
    return { projected, dailyRate: 0, reliable: false, overBy: limit === null ? null : projected - limit };
  }
  const everyday = Math.max(0, i.spent - (i.fixedSpent ?? 0));
  const dailyRate = roundMinor(everyday / p.day);
  const projected = i.spent + dailyRate * (p.days - p.day) + reserved;
  return { projected, dailyRate, reliable: p.day >= MIN_FORECAST_DAYS, overBy: limit === null ? null : projected - limit };
}

// ─── alerts ─────────────────────────────────────────────────────────────────

/** 0 = none yet; 80 and 100 are the two alerts a budget gives. */
export type AlertLevel = 0 | 80 | 100;

/** The alert level `spent` has reached: 80 at 80% or more of the limit, 100 at the limit. */
export function levelOf(spent: Minor, limit: Minor): AlertLevel {
  if (limit <= 0) return spent > 0 ? 100 : 0;
  if (spent >= limit) return 100;
  return spent * 5 >= limit * 4 ? 80 : 0;
}

/**
 * The alert to give now, or 0 for none. `previous` is the highest level already given in this
 * period, so each level fires once per period; jumping straight past 80% reports 100 only.
 */
export function alertLevel(spent: Minor, limit: Minor, previous: AlertLevel): AlertLevel {
  const now = levelOf(spent, limit);
  return now > previous ? now : 0;
}

// ─── spending index ─────────────────────────────────────────────────────────

export interface PeriodSpend {
  /** My share of spending in the period, refunds netted, `exclude_from_budget` left out. */
  total: Minor;
  /** By category id ('' = uncategorised). */
  byCategory: Map<string, Minor>;
  /** The part of `total` that came from recurring payments (bills, EMIs, subscriptions). */
  fixed: Minor;
}

/** Spending per period, keyed by the period's first day. */
export type SpendIndex = Map<LocalDate, PeriodSpend>;

/**
 * One pass over the ledger: spending per period and category. Same rules as `usePeriodSummary`
 * (my share, refunds net, excluded rows skipped), which is what lets Home, budgets and Activity
 * reconcile for any month start day, February and year boundaries included.
 */
export function indexSpend(
  txns: Iterable<Transaction>,
  dateOf: Map<string, LocalDate> | ((t: Transaction) => LocalDate),
  lines: Map<string, TransactionLine[]>,
  isExpenseCategory: (id: string | null) => boolean,
  startDay: number,
): SpendIndex {
  const out: SpendIndex = new Map();
  const startOf = new Map<LocalDate, LocalDate>();
  for (const t of txns) {
    if (t.deleted_at || t.exclude_from_budget) continue;
    const parts = spendParts(t, lines.get(t.id), isExpenseCategory);
    if (!parts.length) continue;
    const date = typeof dateOf === 'function' ? dateOf(t) : dateOf.get(t.id);
    if (!date) continue;
    let key = startOf.get(date);
    if (!key) {
      key = periodOf(date, startDay).start;
      startOf.set(date, key);
    }
    let entry = out.get(key);
    if (!entry) {
      entry = { total: 0, byCategory: new Map(), fixed: 0 };
      out.set(key, entry);
    }
    for (const part of parts) {
      entry.total += part.amount;
      if (t.recurring_id) entry.fixed += part.amount;
      const cat = part.category_id ?? '';
      entry.byCategory.set(cat, (entry.byCategory.get(cat) ?? 0) + part.amount);
    }
  }
  return out;
}

/** Spending of a period from an index (0 when nothing was spent). */
export const totalIn = (index: SpendIndex, period: Period): Minor => index.get(period.start)?.total ?? 0;

type CategoryLike = Pick<Category, 'id' | 'parent_id' | 'kind' | 'budget_type' | 'name' | 'position'> & { archived?: boolean; deleted_at?: string | null };

/** Category id → its sub-category ids (one level). */
export function childrenOf(categories: Array<Pick<Category, 'id' | 'parent_id'>>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of categories) {
    if (!c.parent_id) continue;
    const list = out.get(c.parent_id);
    if (list) list.push(c.id);
    else out.set(c.parent_id, [c.id]);
  }
  return out;
}

/** What a category budget covers in a period: the category plus its sub-categories. */
export function categorySpent(entry: PeriodSpend | undefined, categoryId: string, kids: Map<string, string[]>): Minor {
  if (!entry) return 0;
  let sum = entry.byCategory.get(categoryId) ?? 0;
  for (const k of kids.get(categoryId) ?? []) sum += entry.byCategory.get(k) ?? 0;
  return sum;
}

// ─── rollover ───────────────────────────────────────────────────────────────

/** Rollover never looks back further than this many periods. */
export const MAX_ROLLOVER_PERIODS = 24;

/**
 * What carries into `period` from the periods before it. Each earlier period contributes its
 * limit (an override counts for its own period only) plus what carried into it, minus what was
 * spent: unspent money carries forward, overspending carries as a smaller amount to use. The chain
 * runs once from the budget's first period, so a period is never counted twice. 0 when the
 * budget doesn't roll over or hasn't started before this period.
 */
export function rolloverFor(
  budget: Budget,
  overrides: Iterable<BudgetOverride>,
  spentIn: (p: Period) => Minor,
  period: Period,
  startDay: number,
): Minor {
  if (!budget.rollover) return 0;
  const first = periodOf(budget.starts_on, startDay);
  if (first.start >= period.start) return 0;
  const ov = overrideMap(overrides, budget.id);
  // Earliest period to start the chain from: the budget's first, but no further back than the cap.
  let from = 0;
  for (let k = 1; k <= MAX_ROLLOVER_PERIODS; k++) {
    if (shiftPeriod(period, -k, startDay).start < first.start) break;
    from = k;
  }
  let carry = 0;
  for (let k = from; k >= 1; k--) {
    const q = shiftPeriod(period, -k, startDay);
    const limit = ov.get(q.start)?.amount ?? budget.amount;
    carry = limit + carry - spentIn(q);
  }
  return carry;
}

// ─── evaluating budgets ─────────────────────────────────────────────────────

export interface BudgetEval {
  budget: Budget;
  /** null = the overall limit. */
  categoryId: string | null;
  type: BudgetType;
  /** The standing amount. */
  base: Minor;
  /** This period's amount (an override wins). */
  limit: Minor;
  overridden: boolean;
  /** Carried in from earlier periods (0 without rollover). */
  carry: Minor;
  /** limit + carry: what there is to spend. */
  available: Minor;
  spent: Minor;
  /** available − spent; negative = over. */
  left: Minor;
  /** spent ÷ available (can pass 1); 0 with nothing available and nothing spent. */
  used: number;
  /** null for fixed and non-monthly budgets, which aren't paced. */
  pace: Pace | null;
  status: Status;
  word: string;
}

export function evaluateBudget(i: {
  budget: Budget;
  overrides: Iterable<BudgetOverride>;
  type: BudgetType;
  spentIn: (p: Period) => Minor;
  period: Period;
  today: LocalDate;
  startDay: number;
}): BudgetEval {
  const { budget, period } = i;
  const found = budgetFor([budget], i.overrides, budget.category_id, period);
  const base = budget.amount;
  const limit = found ? found.limit : base;
  const carry = rolloverFor(budget, i.overrides, i.spentIn, period, i.startDay);
  const available = limit + carry;
  const spent = i.spentIn(period);
  const paced = i.type === 'flexible';
  const p = paced ? pace(available, period, i.today) : null;
  const { status, word } = statusOf(spent, available, p);
  return {
    budget,
    categoryId: budget.category_id,
    type: i.type,
    base,
    limit,
    overridden: !!found?.override,
    carry,
    available,
    spent,
    left: available - spent,
    used: available > 0 ? spent / available : spent > 0 ? 1 : 0,
    pace: p,
    status,
    word,
  };
}

export interface BudgetSet {
  overall: BudgetEval | null;
  /** Category budgets, in the categories' own order. */
  categories: BudgetEval[];
}

/** Every budget that applies to `period`, evaluated against the spending index. */
export function evaluateBudgets(i: {
  budgets: Iterable<Budget>;
  overrides: Iterable<BudgetOverride>;
  categories: CategoryLike[];
  index: SpendIndex;
  period: Period;
  today: LocalDate;
  startDay: number;
}): BudgetSet {
  const overrides = [...i.overrides];
  const kids = childrenOf(i.categories.filter((c) => !c.deleted_at));
  const catById = new Map(i.categories.filter((c) => !c.deleted_at).map((c) => [c.id, c]));
  const common = { overrides, period: i.period, today: i.today, startDay: i.startDay };
  let overall: BudgetEval | null = null;
  const cats: Array<{ ev: BudgetEval; cat: CategoryLike }> = [];
  for (const b of i.budgets) {
    if (!isLive(b) || b.starts_on > i.period.end) continue;
    if (b.category_id === null) {
      if (overall && overall.budget.starts_on <= b.starts_on) continue;
      overall = evaluateBudget({ ...common, budget: b, type: 'flexible', spentIn: (p) => totalIn(i.index, p) });
      continue;
    }
    const cat = catById.get(b.category_id);
    if (!cat || cat.kind !== 'expense') continue;
    const id = cat.id;
    cats.push({ cat, ev: evaluateBudget({ ...common, budget: b, type: cat.budget_type, spentIn: (p) => categorySpent(i.index.get(p.start), id, kids) }) });
  }
  cats.sort((a, b) => a.cat.position - b.cat.position || a.cat.name.localeCompare(b.cat.name));
  return { overall, categories: cats.map((c) => c.ev) };
}

// ─── changing a budget without rewriting the past ───────────────────────────

/**
 * Changing a standing amount "from now on" must not change closed months. Returns the overrides to
 * write that pin the old amount onto every earlier period from the budget's first one that has no
 * override yet, so those periods keep the limit they had. Nothing to pin when the amount is the same.
 */
export function pinsForChange(i: {
  budget: Budget;
  overrides: Iterable<BudgetOverride>;
  newAmount: Minor;
  current: Period;
  startDay: number;
  maxPeriods?: number;
}): Array<{ period_start: LocalDate; amount: Minor }> {
  if (i.newAmount === i.budget.amount) return [];
  const first = periodOf(i.budget.starts_on, i.startDay);
  const ov = overrideMap(i.overrides, i.budget.id);
  const out: Array<{ period_start: LocalDate; amount: Minor }> = [];
  const cap = i.maxPeriods ?? 36;
  for (let k = 1; k <= cap; k++) {
    const p = shiftPeriod(i.current, -k, i.startDay);
    if (p.start < first.start) break;
    if (!ov.has(p.start)) out.push({ period_start: p.start, amount: i.budget.amount });
  }
  return out.reverse();
}

// ─── suggestions for the setup wizard ───────────────────────────────────────

export interface SpendHistory {
  /** Overall spending in each past period, oldest first (zeros included). */
  totals: Minor[];
  /** The same by top-level category. */
  categories: Array<{ category_id: string; spent: Minor[] }>;
}

export interface Suggestion {
  category_id: string;
  /** Average per month over the months that had any spending. */
  average: Minor;
  /** The average rounded up to a figure that is easy to remember. */
  amount: Minor;
}

export interface Suggestions {
  /** Months that had any spending (the divisor). */
  months: number;
  overall: Minor;
  overallAverage: Minor;
  categories: Suggestion[];
}

/** Round up to ₹50 below ₹500, ₹100 below ₹5,000, ₹500 below ₹50,000, else ₹1,000 (in paise). */
export function niceUp(x: Minor): Minor {
  if (x <= 0) return 0;
  const step = x < 50_000 ? 5_000 : x < 500_000 ? 10_000 : x < 5_000_000 ? 50_000 : 100_000;
  return Math.ceil(x / step) * step;
}

/** Categories averaging under this a month (₹200) aren't worth a budget of their own. */
export const MIN_SUGGESTED_AVERAGE = 20_000;
export const MAX_SUGGESTIONS = 8;

/**
 * Budgets suggested from the last few periods' spending: each category's monthly average and the
 * overall average, rounded up to tidy figures. Months with no spending at all (before the owner
 * started logging) don't pull the average down. Nothing is written; the wizard previews these.
 */
export function suggestBudgets(history: SpendHistory): Suggestions {
  const active = history.totals.map((t, i) => (t > 0 ? i : -1)).filter((i) => i >= 0);
  const months = active.length;
  if (!months) return { months: 0, overall: 0, overallAverage: 0, categories: [] };
  const avg = (list: Minor[]) => roundMinor(active.reduce((s, i) => s + (list[i] ?? 0), 0) / months);
  const overallAverage = avg(history.totals);
  const categories = history.categories
    .map((c) => ({ category_id: c.category_id, average: avg(c.spent) }))
    .filter((c) => c.average >= MIN_SUGGESTED_AVERAGE)
    .sort((a, b) => b.average - a.average || a.category_id.localeCompare(b.category_id))
    .slice(0, MAX_SUGGESTIONS)
    .map((c) => ({ ...c, amount: niceUp(c.average) }));
  return { months, overall: niceUp(overallAverage), overallAverage, categories };
}

/**
 * The input for `suggestBudgets` from the spending index: the `count` periods before `current`,
 * oldest first, with sub-category spending rolled into its top-level category.
 */
export function historyFromIndex(
  index: SpendIndex,
  current: Period,
  count: number,
  startDay: number,
  parentOf: (id: string) => string | null,
): SpendHistory {
  const periods: Period[] = [];
  for (let k = count; k >= 1; k--) periods.push(shiftPeriod(current, -k, startDay));
  const byCat = new Map<string, Minor[]>();
  const totals = periods.map((p, i) => {
    const entry = index.get(p.start);
    if (!entry) return 0;
    for (const [cat, amount] of entry.byCategory) {
      if (!cat) continue;
      const top = parentOf(cat) ?? cat;
      let list = byCat.get(top);
      if (!list) {
        list = periods.map(() => 0);
        byCat.set(top, list);
      }
      list[i] += amount;
    }
    return entry.total;
  });
  return { totals, categories: [...byCat].map(([category_id, spent]) => ({ category_id, spent })) };
}

// ─── display helper ─────────────────────────────────────────────────────────

/**
 * Round to the nearest whole unit of the currency (₹2,859.79 → ₹2,860.00). `<Amount fraction="never">`
 * only hides the paise, which drops them (₹2,859.79 shows as ₹2,859); round first when a whole-rupee
 * figure should read as the nearest rupee.
 */
export function roundToUnit(minor: Minor, currency = 'INR'): Minor {
  const f = minorFactor(currency);
  return roundMinor(minor / f) * f;
}
