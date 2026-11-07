// Reports: where the money went, over time, and what to expect. Pure and dependency-free (explicit
// .ts imports, `today` passed in, integer paise), shared by the Insights screens and the Claude
// connector's tools, so a sentence in the app and a sentence from Claude agree.
//
// One rule runs through everything: report totals are the ledger's totals. Spending is *my share*
// (`spendParts` in ledger.ts), refunds net their category, transfers, adjustments and settlements
// never count, and rows marked `exclude_from_budget` are left out exactly as Home, Activity and the
// budgets leave them out (`indexSpend`, `usePeriodSummary`). Trip reports are the one exception:
// a trip is looked at on its own terms, so its excluded rows stay in.
//
// Build the books once (`buildBooks`) and pass them to every report; a report only slices them.
// Every report returns plain data plus a `summary` sentence for the chart's label (and for Claude).
// Amounts inside a sentence go through `books.say`, which the app swaps for a version that honours
// Hide amounts (`withSay`).

import type {
  Category,
  ColorName,
  Currency,
  LocalDate,
  Minor,
  NumberFormat,
  PaymentMode,
  Recurring,
  Transaction,
  TransactionLine,
  TxnKind,
  Weekday,
} from './types.ts';
import { addDays, diffDays, localDateOf, localMinutesOf, periodDays, periodOf, shiftPeriod, weekdayOf, type Period } from './dates.ts';
import { forecastMonthEnd, roundToUnit, type Forecast } from './budget.ts';
import { incomeOf, spendParts, type SpendPart } from './ledger.ts';
import { formatMoney, roundMinor } from './money.ts';
import { fmtMonthKey, monthName, plural, weekdayName } from './format.ts';
import { payeeKey } from './text.ts';

// ─── books ──────────────────────────────────────────────────────────────────

export type Say = (minor: Minor) => string;

export interface ReportFormat {
  currency?: Currency;
  format?: NumberFormat;
}

/** One transaction as a report sees it: its spending by category, its income, and what it was. */
export interface Row {
  id: string;
  date: LocalDate;
  /** ISO instant, for the time of day. */
  at: string;
  kind: TxnKind;
  /** Spending by category (my share, base currency); negative = refunded. Empty for income. */
  parts: SpendPart[];
  /** Sum of `parts`. */
  spent: Minor;
  /** Real income (not a refund). */
  income: Minor;
  /** The whole amount before splitting, base currency (trips show what the group paid). */
  gross: Minor;
  payee: string | null;
  modeId: string | null;
  categoryId: string | null;
  recurring: boolean;
  groupId: string | null;
  /** `exclude_from_budget`: left out of every report except a trip's. */
  excluded: boolean;
}

export interface CategoryInfo {
  id: string | null;
  name: string;
  color: ColorName;
  icon: string;
  parentId: string | null;
}

export interface Books {
  /** Oldest first. */
  rows: Row[];
  categories: Map<string, Category>;
  modes: Map<string, PaymentMode>;
  timeZone: string;
  fmt: ReportFormat;
  /** Whole-unit amount for a sentence ("₹1,240"). */
  say: Say;
}

export interface BooksInput {
  txns: Iterable<Transaction>;
  /** Live category-split lines by transaction id (`linesByTxn`). */
  lines: Map<string, TransactionLine[]>;
  categories: Iterable<Category>;
  modes?: Iterable<PaymentMode>;
  timeZone: string;
  /** The app already knows each transaction's date; without it the date is worked out here. */
  dateOf?: Map<string, LocalDate> | ((t: Transaction) => LocalDate);
  fmt?: ReportFormat;
}

export const wholeSay = (fmt: ReportFormat = {}): Say => {
  const currency = fmt.currency ?? 'INR';
  return (m) => formatMoney(roundToUnit(m, currency), { currency, format: fmt.format, fraction: 'never' });
};

export function buildBooks(input: BooksInput): Books {
  const categories = new Map<string, Category>();
  const expense = new Set<string>();
  for (const c of input.categories) {
    if (c.deleted_at) continue;
    categories.set(c.id, c);
    if (c.kind === 'expense') expense.add(c.id);
  }
  const isExpenseCategory = (id: string | null) => !!id && expense.has(id);
  const rows: Row[] = [];
  const dateOf = input.dateOf;
  for (const t of input.txns) {
    if (t.deleted_at) continue;
    const parts = spendParts(t, input.lines.get(t.id), isExpenseCategory);
    const income = incomeOf(t, isExpenseCategory);
    if (!parts.length && income === 0) continue;
    const date = typeof dateOf === 'function' ? dateOf(t) : (dateOf?.get(t.id) ?? localDateOf(t.occurred_at, input.timeZone));
    let spent = 0;
    for (const p of parts) spent += p.amount;
    rows.push({
      id: t.id,
      date,
      at: t.occurred_at,
      kind: t.kind,
      parts,
      spent,
      income,
      gross: t.kind === 'expense' ? t.amount_base : 0,
      payee: t.payee,
      modeId: t.mode_id,
      categoryId: t.category_id,
      recurring: !!t.recurring_id,
      groupId: t.group_id,
      excluded: t.exclude_from_budget,
    });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const modes = new Map<string, PaymentMode>();
  for (const m of input.modes ?? []) if (!m.deleted_at) modes.set(m.id, m);
  return { rows, categories, modes, timeZone: input.timeZone, fmt: input.fmt ?? {}, say: wholeSay(input.fmt) };
}

/** The same books with another way of writing amounts (the app passes one that honours Hide amounts). */
export const withSay = (books: Books, say: Say): Books => ({ ...books, say });

/** Rows dated from `from` to `to`, both inclusive. Excluded rows are left out unless asked for. */
export function rowsIn(books: Books, from: LocalDate, to: LocalDate, includeExcluded = false): Row[] {
  const rows = books.rows;
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].date < from) lo = mid + 1;
    else hi = mid;
  }
  const out: Row[] = [];
  for (let i = lo; i < rows.length && rows[i].date <= to; i++) {
    if (includeExcluded || !rows[i].excluded) out.push(rows[i]);
  }
  return out;
}

// ─── categories ─────────────────────────────────────────────────────────────

const UNCATEGORISED: CategoryInfo = { id: null, name: 'Uncategorised', color: 'gray', icon: 'dots-three-circle', parentId: null };

export function categoryInfo(books: Books, id: string | null): CategoryInfo {
  const c = id ? books.categories.get(id) : undefined;
  if (!c) return UNCATEGORISED;
  return { id: c.id, name: c.name, color: c.color, icon: c.icon, parentId: c.parent_id && books.categories.has(c.parent_id) ? c.parent_id : null };
}

/** The top-level category a category rolls up into (itself when it has no parent). Null = uncategorised. */
export function topCategoryId(books: Books, id: string | null): string | null {
  let c = id ? books.categories.get(id) : undefined;
  let guard = 0;
  while (c?.parent_id && books.categories.has(c.parent_id) && guard++ < 4) c = books.categories.get(c.parent_id);
  return c ? c.id : null;
}

export interface CategorySlice {
  /** null = uncategorised. */
  id: string | null;
  name: string;
  color: ColorName;
  icon: string;
  amount: Minor;
  /** Share of the positive spending, 0–1. */
  share: number;
  /** Transactions behind it. */
  count: number;
  /** True when drilling in shows sub-categories. */
  hasChildren: boolean;
  /** In a drill-down: spending on the parent itself, not in any sub-category. */
  own?: boolean;
}

export interface CategorySpend {
  from: LocalDate;
  to: LocalDate;
  /** What was spent, refunds netted: the same figure Home and Activity show. */
  total: Minor;
  /** Categories with spending, largest first. Their amounts plus `credits` make `total`. */
  slices: CategorySlice[];
  /** Categories whose refunds outweigh their spending, added up (zero or negative). */
  credits: Minor;
  /** Sum of the slices. */
  positive: Minor;
  count: number;
  /** In a drill-down, the parent. */
  parent: CategoryInfo | null;
  summary: string;
}

const pct = (share: number) => (share > 0 && share < 0.005 ? 'under 1%' : `${Math.round(share * 100)}%`);

/**
 * Spending by top-level category (sub-categories rolled in). With `parentId`, the sub-categories of
 * that one category, plus a slice for spending on the parent itself, so the slices add up to the
 * parent's total.
 */
export function spendingByCategory(books: Books, from: LocalDate, to: LocalDate, parentId?: string): CategorySpend {
  const amounts = new Map<string | null, Minor>();
  const counts = new Map<string | null, number>();
  const hasKids = new Set<string>();
  for (const c of books.categories.values()) if (c.parent_id && books.categories.has(c.parent_id)) hasKids.add(c.parent_id);
  let count = 0;
  for (const row of rowsIn(books, from, to)) {
    if (!row.parts.length) continue;
    let counted = false;
    const seen = new Set<string | null>();
    for (const p of row.parts) {
      const top = topCategoryId(books, p.category_id);
      if (parentId !== undefined && top !== parentId) continue;
      let key: string | null = top;
      if (parentId !== undefined) {
        // One level down: the child of the parent that holds this category (or the parent itself).
        let c = p.category_id ? books.categories.get(p.category_id) : undefined;
        let guard = 0;
        while (c?.parent_id && c.parent_id !== parentId && books.categories.has(c.parent_id) && guard++ < 4) c = books.categories.get(c.parent_id);
        key = c && c.id !== parentId ? c.id : parentId;
      }
      amounts.set(key, (amounts.get(key) ?? 0) + p.amount);
      if (!seen.has(key)) {
        seen.add(key);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      counted = true;
    }
    if (counted) count++;
  }
  let positive = 0;
  let credits = 0;
  for (const v of amounts.values()) {
    if (v > 0) positive += v;
    else credits += v;
  }
  const slices: CategorySlice[] = [];
  for (const [id, amount] of amounts) {
    if (amount <= 0) continue;
    const info = categoryInfo(books, id);
    slices.push({
      id,
      name: parentId !== undefined && id === parentId ? 'No sub-category' : info.name,
      color: info.color,
      icon: info.icon,
      amount,
      share: positive > 0 ? amount / positive : 0,
      count: counts.get(id) ?? 0,
      hasChildren: parentId === undefined && id !== null && hasKids.has(id),
      own: parentId !== undefined && id === parentId ? true : undefined,
    });
  }
  slices.sort((a, b) => b.amount - a.amount || (a.name < b.name ? -1 : 1));
  const total = positive + credits;
  const parent = parentId !== undefined ? categoryInfo(books, parentId) : null;
  let summary: string;
  if (!slices.length) summary = parent ? `Nothing spent on ${parent.name} in this period.` : 'Nothing spent in this period.';
  else {
    const top = slices[0];
    summary = parent
      ? `${top.name} was ${pct(top.share)} of ${parent.name}, ${books.say(top.amount)} of ${books.say(total)}.`
      : `${top.name} was ${pct(top.share)} of spending, ${books.say(top.amount)} of ${books.say(total)}.`;
  }
  return { from, to, total, slices, credits, positive, count, parent, summary };
}

/**
 * The transactions behind a slice of `spendingByCategory`, newest first. `tree` (default) takes a
 * category and its sub-categories; `only` takes just that category (the "No sub-category" slice).
 * Null is uncategorised.
 */
export function rowsForCategory(books: Books, from: LocalDate, to: LocalDate, categoryId: string | null, scope: 'tree' | 'only' = 'tree'): Row[] {
  const under = (id: string | null) => {
    // The category itself or any ancestor of it is the one asked for.
    let c = id ? books.categories.get(id) : undefined;
    if (!c) return categoryId === null;
    for (let guard = 0; c && guard < 4; guard++) {
      if (c.id === categoryId) return true;
      c = c.parent_id ? books.categories.get(c.parent_id) : undefined;
    }
    return false;
  };
  const hit = (id: string | null) => (scope === 'only' ? (categoryId === null ? !id || !books.categories.has(id) : id === categoryId) : under(id));
  return rowsIn(books, from, to)
    .filter((r) => r.parts.some((p) => hit(p.category_id)))
    .reverse();
}

// ─── compare with usual ─────────────────────────────────────────────────────

export interface CategoryChange {
  id: string | null;
  name: string;
  color: ColorName;
  icon: string;
  current: Minor;
  /** Average of the same stretch in earlier periods. */
  usual: Minor;
  /** current − usual: positive = more than usual. */
  delta: Minor;
}

export interface PeriodComparison {
  period: Period;
  /** The last day compared (today for the current period, else the period's end). */
  through: LocalDate;
  /** Days of the period compared. */
  days: number;
  current: Minor;
  usual: Minor;
  delta: Minor;
  /** How many earlier periods the average rests on. */
  periodsUsed: number;
  /** False with fewer than two earlier periods or fewer than five days: say nothing rather than guess. */
  reliable: boolean;
  /** Top-level categories, biggest change first. */
  categories: CategoryChange[];
  /** The change worth mentioning, if any. */
  largest: CategoryChange | null;
  summary: string;
}

/** A change smaller than this (₹200) or than a fifth of the usual is noise. */
export const MIN_NOTABLE_CHANGE: Minor = 20_000;
export const MIN_NOTABLE_RATIO = 0.2;

const notable = (c: { delta: Minor; usual: Minor }) => Math.abs(c.delta) >= MIN_NOTABLE_CHANGE && Math.abs(c.delta) >= c.usual * MIN_NOTABLE_RATIO;

/**
 * This period so far against the same stretch of the last few periods: "Food is ₹1,240 over your
 * usual" means ₹1,240 more than the average of days 1 to N of the previous months, N being how many
 * days of this one are gone. A closed period compares the whole period.
 */
export function comparePeriods(books: Books, period: Period, today: LocalDate, startDay: number, history = 3): PeriodComparison {
  const through = today < period.start ? addDays(period.start, -1) : today > period.end ? period.end : today;
  const days = Math.max(0, diffDays(period.start, through) + 1);
  const firstDate = books.rows.length ? books.rows[0].date : null;
  const currentBy = new Map<string | null, Minor>();
  for (const row of rowsIn(books, period.start, through)) {
    for (const p of row.parts) {
      const top = topCategoryId(books, p.category_id);
      currentBy.set(top, (currentBy.get(top) ?? 0) + p.amount);
    }
  }
  const usualBy = new Map<string | null, Minor>();
  let periodsUsed = 0;
  let usualTotal = 0;
  for (let k = 1; k <= history; k++) {
    const p = shiftPeriod(period, -k, startDay);
    if (firstDate === null || p.end < firstDate) continue;
    const cut = days > 0 ? addDays(p.start, Math.min(days, periodDays(p)) - 1) : addDays(p.start, -1);
    const rows = rowsIn(books, p.start, cut);
    if (!rows.some((r) => r.parts.length)) continue;
    periodsUsed++;
    for (const row of rows) {
      for (const part of row.parts) {
        const top = topCategoryId(books, part.category_id);
        usualBy.set(top, (usualBy.get(top) ?? 0) + part.amount);
        usualTotal += part.amount;
      }
    }
  }
  const avg = (v: Minor) => (periodsUsed ? roundMinor(v / periodsUsed) : 0);
  const ids = new Set<string | null>([...currentBy.keys(), ...usualBy.keys()]);
  const categories: CategoryChange[] = [];
  for (const id of ids) {
    const current = currentBy.get(id) ?? 0;
    const usual = avg(usualBy.get(id) ?? 0);
    if (current === 0 && usual === 0) continue;
    const info = categoryInfo(books, id);
    categories.push({ id, name: info.name, color: info.color, icon: info.icon, current, usual, delta: current - usual });
  }
  categories.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const current = [...currentBy.values()].reduce((s, v) => s + v, 0);
  const usual = avg(usualTotal);
  const reliable = periodsUsed >= 2 && days >= 5;
  const largest = reliable ? (categories.find(notable) ?? null) : null;
  let summary: string;
  if (!reliable) summary = 'Needs two earlier months of spending to compare.';
  else if (largest) {
    summary = `${largest.name} is ${books.say(Math.abs(largest.delta))} ${largest.delta > 0 ? 'over' : 'under'} your usual.`;
  } else if (Math.abs(current - usual) >= MIN_NOTABLE_CHANGE) {
    summary = `You've spent ${books.say(Math.abs(current - usual))} ${current > usual ? 'more' : 'less'} than usual by this point.`;
  } else summary = 'Spending is in line with your usual.';
  return { period, through, days, current, usual, delta: current - usual, periodsUsed, reliable, categories, largest, summary };
}

// ─── over time ──────────────────────────────────────────────────────────────

export interface StackPart {
  /** A category id, or `OTHER`. */
  id: string;
  amount: Minor;
}
export const OTHER = '__other';

export interface SeriesPoint {
  start: LocalDate;
  end: LocalDate;
  /** "2026-11" */
  month: string;
  spent: Minor;
  income: Minor;
  /** income − spent. */
  net: Minor;
  /** Spending by the legend's categories, then everything else; amounts are never negative. */
  stack: StackPart[];
  /** True for the period still running. */
  partial: boolean;
  /** Days with any spending. */
  activeDays: number;
}

export interface MonthlySeries {
  points: SeriesPoint[];
  /** The categories drawn in the stacks (largest across the window first), without `OTHER`. */
  legend: Array<{ id: string; name: string; color: ColorName }>;
  /** Mean spending of finished periods with spending (the running one only when it is the only one). */
  average: Minor;
  averageOver: number;
  /** Periods that have any spending. */
  withData: number;
  summary: string;
}

export const LEGEND_SIZE = 5;

function seriesOver(books: Books, spans: Array<{ start: LocalDate; end: LocalDate; month: string }>, today: LocalDate): MonthlySeries {
  const totals = new Map<string, Minor>();
  const per = spans.map((s) => {
    const by = new Map<string, Minor>();
    let spent = 0;
    let income = 0;
    const days = new Set<LocalDate>();
    for (const row of rowsIn(books, s.start, s.end)) {
      income += row.income;
      if (row.parts.length) days.add(row.date);
      for (const p of row.parts) {
        const top = topCategoryId(books, p.category_id) ?? '';
        by.set(top, (by.get(top) ?? 0) + p.amount);
        spent += p.amount;
      }
    }
    for (const [id, v] of by) if (v > 0) totals.set(id, (totals.get(id) ?? 0) + v);
    return { s, by, spent, income, active: days.size };
  });
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, LEGEND_SIZE);
  const legend = ranked.map(([id]) => {
    const info = categoryInfo(books, id || null);
    return { id, name: info.name, color: info.color };
  });
  const legendIds = new Set(legend.map((l) => l.id));
  const points: SeriesPoint[] = per.map(({ s, by, spent, income, active }) => {
    const stack: StackPart[] = [];
    for (const l of legend) stack.push({ id: l.id, amount: Math.max(0, by.get(l.id) ?? 0) });
    let other = 0;
    for (const [id, v] of by) if (!legendIds.has(id) && v > 0) other += v;
    stack.push({ id: OTHER, amount: other });
    return { start: s.start, end: s.end, month: s.month, spent, income, net: income - spent, stack, partial: today >= s.start && today <= s.end, activeDays: active };
  });
  const withSpend = points.filter((p) => p.spent > 0);
  const finished = withSpend.filter((p) => !p.partial);
  const basis = finished.length ? finished : withSpend;
  const average = basis.length ? roundMinor(basis.reduce((s, p) => s + p.spent, 0) / basis.length) : 0;
  let summary: string;
  if (!withSpend.length) summary = 'No spending in this window.';
  else {
    const top = withSpend.reduce((a, b) => (b.spent > a.spent ? b : a));
    const label = fmtMonthKey(top.month);
    summary = `${plural(withSpend.length, 'month')} of spending, ${books.say(average)} a month on average. ${label} was the highest at ${books.say(top.spent)}.`;
  }
  return { points, legend, average, averageOver: basis.length, withData: withSpend.length, summary };
}

/** The last `count` periods ending with the one that holds `today`, oldest first. */
export function monthlySeries(books: Books, today: LocalDate, startDay: number, count = 6): MonthlySeries {
  const last = periodOf(today, startDay);
  const spans: Period[] = [];
  for (let i = count - 1; i >= 0; i--) spans.push(shiftPeriod(last, -i, startDay));
  return seriesOver(books, spans, today);
}

/** Calendar months of one year, January to December (the year in review ignores the month start day). */
export function calendarYearSeries(books: Books, year: number, today: LocalDate): MonthlySeries {
  const spans: Array<{ start: LocalDate; end: LocalDate; month: string }> = [];
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    const start = `${year}-${mm}-01`;
    const end = addDays(m === 12 ? `${year + 1}-01-01` : `${year}-${String(m + 1).padStart(2, '0')}-01`, -1);
    spans.push({ start, end, month: `${year}-${mm}` });
  }
  return seriesOver(books, spans, today);
}

// ─── cash flow ──────────────────────────────────────────────────────────────

export interface CashFlow {
  income: Minor;
  spent: Minor;
  net: Minor;
  /** net ÷ income, or null without income. Negative when spending beat income. */
  savingsRate: number | null;
  summary: string;
}

export function cashFlow(books: Books, from: LocalDate, to: LocalDate): CashFlow {
  let income = 0;
  let spent = 0;
  for (const row of rowsIn(books, from, to)) {
    income += row.income;
    spent += row.spent;
  }
  const net = income - spent;
  const savingsRate = income > 0 ? net / income : null;
  let summary: string;
  if (income === 0 && spent === 0) summary = 'No money moved in this period.';
  else if (income === 0) summary = `${books.say(spent)} went out and no income came in.`;
  else if (net >= 0) summary = `${books.say(income)} came in and ${books.say(spent)} went out, so ${books.say(net)} was left, ${Math.round((savingsRate ?? 0) * 100)}% of income.`;
  else summary = `${books.say(income)} came in and ${books.say(spent)} went out, so ${books.say(-net)} more went out than came in.`;
  return { income, spent, net, savingsRate, summary };
}

// ─── money flow (Sankey) ────────────────────────────────────────────────────

export interface FlowNode {
  id: string;
  name: string;
  color: ColorName;
  /** 0 sources, 1 the hub, 2 destinations. */
  column: 0 | 1 | 2;
  value: Minor;
}
export interface FlowLink {
  source: string;
  target: string;
  value: Minor;
}
export interface MoneyFlow {
  nodes: FlowNode[];
  links: FlowLink[];
  /** Everything that came in (income, refunds, or savings dipped into). Equals `outflow`. */
  inflow: Minor;
  /** Everything that went out or was left over. */
  outflow: Minor;
  summary: string;
}

export const HUB = 'hub';
export const LEFT_OVER = 'left-over';
export const FROM_SAVINGS = 'from-savings';
export const REFUNDS = 'refunds';
const ELSE = 'everything-else';

/**
 * Income → "Money in" → where it went. A shortfall shows as "From savings" on the left, a surplus as
 * "Left over" on the right, so what goes in always equals what comes out.
 */
export function moneyFlow(books: Books, from: LocalDate, to: LocalDate, maxSources = 4, maxTargets = 7): MoneyFlow {
  const sources = new Map<string, Minor>();
  const targets = new Map<string | null, Minor>();
  for (const row of rowsIn(books, from, to)) {
    if (row.income) {
      const key = topCategoryId(books, row.categoryId) ?? '';
      sources.set(key, (sources.get(key) ?? 0) + row.income);
    }
    for (const p of row.parts) {
      const top = topCategoryId(books, p.category_id);
      targets.set(top, (targets.get(top) ?? 0) + p.amount);
    }
  }
  let credits = 0;
  const positives: Array<[string | null, Minor]> = [];
  for (const [id, v] of targets) {
    if (v > 0) positives.push([id, v]);
    else credits += -v;
  }
  positives.sort((a, b) => b[1] - a[1]);
  const need = positives.reduce((s, [, v]) => s + v, 0);

  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  const incomeRanked = [...sources.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  let have = 0;
  let incomeSum = 0;
  const addSource = (id: string, name: string, color: ColorName, value: Minor, isIncome = false) => {
    if (value <= 0) return;
    nodes.push({ id, name, color, column: 0, value });
    links.push({ source: id, target: HUB, value });
    have += value;
    if (isIncome) incomeSum += value;
  };
  // Fold the tail into "Other income", unless it is a single source (which keeps its own name).
  const head = incomeRanked.slice(0, Math.max(1, maxSources - 1));
  const tail = incomeRanked.slice(head.length);
  for (const [id, v] of tail.length === 1 ? [...head, tail[0]] : head) {
    const info = categoryInfo(books, id || null);
    addSource(`in:${id}`, id ? info.name : 'Other income', id ? info.color : 'gray', v, true);
  }
  if (tail.length > 1) addSource('in:other', 'Other income', 'gray', tail.reduce((s, [, v]) => s + v, 0), true);
  addSource(REFUNDS, 'Refunds', 'mint', credits);
  if (need > have) addSource(FROM_SAVINGS, 'From savings', 'gray', need - have);

  const left = have - need;
  const topTargets = positives.slice(0, maxTargets > 1 ? maxTargets - 1 : 1);
  const restTargets = positives.slice(topTargets.length);
  const showAll = restTargets.length === 1 ? positives : topTargets;
  let out = 0;
  const addTarget = (id: string, name: string, color: ColorName, value: Minor) => {
    if (value <= 0) return;
    nodes.push({ id, name, color, column: 2, value });
    links.push({ source: HUB, target: id, value });
    out += value;
  };
  for (const [id, v] of showAll) {
    const info = categoryInfo(books, id);
    addTarget(`out:${id ?? ''}`, info.name, info.color, v);
  }
  if (restTargets.length > 1) addTarget(ELSE, 'Everything else', 'gray', restTargets.reduce((s, [, v]) => s + v, 0));
  if (left > 0) addTarget(LEFT_OVER, 'Left over', 'green', left);

  const inflow = have;
  if (inflow > 0) nodes.push({ id: HUB, name: 'Money in', color: 'gray', column: 1, value: inflow });
  const spent = need - credits;
  let summary: string;
  if (!links.length) summary = 'No money moved in this period.';
  else if (incomeSum === 0) summary = `${books.say(spent)} went out and no income came in.`;
  else if (left > 0) summary = `${books.say(incomeSum)} came in, ${books.say(spent)} went out and ${books.say(left)} was left over.`;
  else if (spent > incomeSum) summary = `${books.say(incomeSum)} came in and ${books.say(spent)} went out, ${books.say(spent - incomeSum)} more than came in.`;
  else summary = `${books.say(incomeSum)} came in and ${books.say(spent)} went out.`;
  return { nodes, links, inflow, outflow: out, summary };
}

// ─── days: heatmap, weekdays, time of day ───────────────────────────────────

export interface DayCell {
  date: LocalDate;
  /** Spending that day (may be negative on a refund day). */
  amount: Minor;
  count: number;
  /** 0 = nothing spent, 1–4 = quartile of the days that had spending. */
  level: 0 | 1 | 2 | 3 | 4;
}

export interface Heatmap {
  from: LocalDate;
  to: LocalDate;
  days: DayCell[];
  total: Minor;
  activeDays: number;
  /** The most expensive day, if any. */
  busiest: DayCell | null;
  summary: string;
}

/** Spending per day with a level from 0 to 4. Levels are quartiles of the days that had spending, so one big day doesn't wash out the rest. */
export function heatmap(books: Books, from: LocalDate, to: LocalDate): Heatmap {
  const byDay = new Map<LocalDate, { amount: Minor; count: number }>();
  for (const row of rowsIn(books, from, to)) {
    if (!row.parts.length) continue;
    const d = byDay.get(row.date);
    if (d) {
      d.amount += row.spent;
      d.count++;
    } else byDay.set(row.date, { amount: row.spent, count: 1 });
  }
  const positive = [...byDay.values()].map((d) => d.amount).filter((a) => a > 0).sort((a, b) => a - b);
  const q = (f: number) => positive[Math.min(positive.length - 1, Math.floor(positive.length * f))];
  const cuts = positive.length ? [q(0.25), q(0.5), q(0.75)] : [0, 0, 0];
  const level = (a: Minor): DayCell['level'] => (a <= 0 ? 0 : a < cuts[0] ? 1 : a < cuts[1] ? 2 : a < cuts[2] ? 3 : 4);
  const days: DayCell[] = [];
  let total = 0;
  let busiest: DayCell | null = null;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const v = byDay.get(d);
    const cell: DayCell = { date: d, amount: v?.amount ?? 0, count: v?.count ?? 0, level: level(v?.amount ?? 0) };
    days.push(cell);
    total += cell.amount;
    if (cell.amount > 0 && (!busiest || cell.amount > busiest.amount)) busiest = cell;
  }
  const activeDays = days.filter((c) => c.amount > 0).length;
  const summary = busiest
    ? `Spending on ${plural(activeDays, 'day')}. The most was ${books.say(busiest.amount)} on ${weekdayName(busiest.date)} ${Number(busiest.date.slice(8))} ${monthName(Number(busiest.date.slice(5, 7)), true)}.`
    : 'Nothing spent in this window.';
  return { from, to, days, total, activeDays, busiest, summary };
}

export interface WeekdayStat {
  weekday: Weekday;
  name: string;
  total: Minor;
  /** How many of that weekday are in the window. */
  days: number;
  /** total ÷ days, so a quiet Sunday and a busy Saturday compare fairly. */
  average: Minor;
}

export const TIME_BUCKETS = [
  { id: 'morning', name: 'Morning', hours: '5 am to noon', from: 5 * 60, to: 12 * 60 },
  { id: 'afternoon', name: 'Afternoon', hours: 'noon to 5 pm', from: 12 * 60, to: 17 * 60 },
  { id: 'evening', name: 'Evening', hours: '5 to 9 pm', from: 17 * 60, to: 21 * 60 },
  { id: 'night', name: 'Night', hours: '9 pm to 5 am', from: 21 * 60, to: 29 * 60 },
] as const;
export type TimeBucketId = (typeof TIME_BUCKETS)[number]['id'];

export interface TimeStat {
  id: TimeBucketId;
  name: string;
  hours: string;
  total: Minor;
  count: number;
  share: number;
}

export interface WeekdayPattern {
  weekdays: WeekdayStat[];
  times: TimeStat[];
  total: Minor;
  /** The weekday with the highest daily average, if there is enough to say. */
  busiestWeekday: WeekdayStat | null;
  busiestTime: TimeStat | null;
  summary: string;
}

/** Spending by weekday (as a daily average) and by time of day. `to` should not be after today. */
export function weekdayPattern(books: Books, from: LocalDate, to: LocalDate): WeekdayPattern {
  const totals = new Array<Minor>(8).fill(0);
  const dayCounts = new Array<number>(8).fill(0);
  for (let d = from; d <= to; d = addDays(d, 1)) dayCounts[weekdayOf(d)]++;
  const timeTotals = new Array<Minor>(4).fill(0);
  const timeCounts = new Array<number>(4).fill(0);
  let total = 0;
  let txns = 0;
  for (const row of rowsIn(books, from, to)) {
    if (!row.parts.length) continue;
    totals[weekdayOf(row.date)] += row.spent;
    total += row.spent;
    if (row.spent > 0) {
      const m = localMinutesOf(row.at, books.timeZone);
      const mins = m < 5 * 60 ? m + 24 * 60 : m;
      const i = TIME_BUCKETS.findIndex((b) => mins >= b.from && mins < b.to);
      timeTotals[i] += row.spent;
      timeCounts[i]++;
      txns++;
    }
  }
  const weekdays: WeekdayStat[] = ([1, 2, 3, 4, 5, 6, 7] as Weekday[]).map((w) => ({
    weekday: w,
    name: weekdayName(addDays('2026-11-02', w - 1)),
    total: totals[w],
    days: dayCounts[w],
    average: dayCounts[w] ? roundMinor(totals[w] / dayCounts[w]) : 0,
  }));
  const timeSum = timeTotals.reduce((s, v) => s + v, 0);
  const times: TimeStat[] = TIME_BUCKETS.map((b, i) => ({ id: b.id, name: b.name, hours: b.hours, total: timeTotals[i], count: timeCounts[i], share: timeSum > 0 ? timeTotals[i] / timeSum : 0 }));
  const enough = txns >= 10 && weekdays.filter((w) => w.days > 0).length >= 5;
  const busiestWeekday = enough ? weekdays.reduce((a, b) => (b.average > a.average ? b : a)) : null;
  const busiestTime = enough ? times.reduce((a, b) => (b.total > a.total ? b : a)) : null;
  const summary =
    busiestWeekday && busiestTime && busiestWeekday.average > 0
      ? `${busiestWeekday.name}s cost the most, about ${books.say(busiestWeekday.average)} a day. Most spending happens in the ${busiestTime.name.toLowerCase()}.`
      : 'Needs a couple of weeks of spending to show a pattern.';
  return { weekdays, times, total, busiestWeekday, busiestTime, summary };
}

// ─── payees, modes ──────────────────────────────────────────────────────────

export interface PayeeStat {
  key: string;
  name: string;
  amount: Minor;
  count: number;
  share: number;
  /** The top-level category most of it went to. */
  categoryId: string | null;
}

export interface TopPayees {
  items: PayeeStat[];
  /** Spending with no payee named. */
  unnamed: Minor;
  /** All spending in the window (named and not). */
  total: Minor;
  summary: string;
}

export function topPayees(books: Books, from: LocalDate, to: LocalDate, limit = 10): TopPayees {
  const map = new Map<string, { names: Map<string, number>; amount: Minor; count: number; cats: Map<string | null, Minor> }>();
  let unnamed = 0;
  let total = 0;
  for (const row of rowsIn(books, from, to)) {
    if (!row.parts.length) continue;
    total += row.spent;
    const key = row.payee ? payeeKey(row.payee) : '';
    if (!key) {
      unnamed += row.spent;
      continue;
    }
    let e = map.get(key);
    if (!e) {
      e = { names: new Map(), amount: 0, count: 0, cats: new Map() };
      map.set(key, e);
    }
    e.names.set(row.payee!, (e.names.get(row.payee!) ?? 0) + 1);
    e.amount += row.spent;
    if (row.spent > 0) e.count++;
    for (const p of row.parts) {
      const top = topCategoryId(books, p.category_id);
      e.cats.set(top, (e.cats.get(top) ?? 0) + p.amount);
    }
  }
  const named = [...map.entries()].filter(([, e]) => e.amount > 0);
  const namedTotal = named.reduce((s, [, e]) => s + e.amount, 0);
  const items: PayeeStat[] = named
    .map(([key, e]) => ({
      key,
      name: [...e.names.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0],
      amount: e.amount,
      count: e.count,
      share: namedTotal > 0 ? e.amount / namedTotal : 0,
      categoryId: [...e.cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    }))
    .sort((a, b) => b.amount - a.amount || (a.name < b.name ? -1 : 1))
    .slice(0, limit);
  const summary = items.length
    ? `${items[0].name} took the most, ${books.say(items[0].amount)} over ${plural(items[0].count, 'payment')}.`
    : 'No payees named in this period.';
  return { items, unnamed, total, summary };
}

export interface ModeStat {
  /** null = no mode set. */
  id: string | null;
  name: string;
  key: string;
  amount: Minor;
  count: number;
  share: number;
}

export interface ModeSplit {
  items: ModeStat[];
  total: Minor;
  summary: string;
}

export function byMode(books: Books, from: LocalDate, to: LocalDate): ModeSplit {
  const map = new Map<string | null, { amount: Minor; count: number }>();
  for (const row of rowsIn(books, from, to)) {
    if (!row.parts.length) continue;
    const e = map.get(row.modeId) ?? { amount: 0, count: 0 };
    e.amount += row.spent;
    if (row.spent > 0) e.count++;
    map.set(row.modeId, e);
  }
  const positive = [...map.values()].reduce((s, e) => s + Math.max(0, e.amount), 0);
  const items: ModeStat[] = [...map.entries()]
    .filter(([, e]) => e.amount > 0)
    .map(([id, e]) => {
      const mode = id ? books.modes.get(id) : undefined;
      return { id, name: mode?.name ?? 'No mode', key: mode?.key ?? 'none', amount: e.amount, count: e.count, share: positive > 0 ? e.amount / positive : 0 };
    })
    .sort((a, b) => b.amount - a.amount || (a.name < b.name ? -1 : 1));
  const total = [...map.values()].reduce((s, e) => s + e.amount, 0);
  const summary = items.length ? `${items[0].name} was ${pct(items[0].share)} of spending, ${books.say(items[0].amount)} of ${books.say(total)}.` : 'Nothing spent in this period.';
  return { items, total, summary };
}

// ─── forecast ───────────────────────────────────────────────────────────────

export interface ForecastReport {
  period: Period;
  spent: Minor;
  /** The part of `spent` that was bills and other recurring payments. */
  fixedSpent: Minor;
  forecast: Forecast;
  /** Running total, one point per day from the start of the period through today. */
  actual: Array<{ date: LocalDate; cumulative: Minor }>;
  /** Today's running total to where the period is expected to end. */
  projection: Array<{ date: LocalDate; cumulative: Minor }>;
  limit: Minor | null;
  summary: string;
}

/** `limit` is the amount available this period; `reserved` the bills still to pay (E's `obligationsIn`). */
export function forecastReport(books: Books, period: Period, today: LocalDate, opts: { limit?: Minor | null; reserved?: Minor } = {}): ForecastReport {
  const through = today > period.end ? period.end : today;
  const byDay = new Map<LocalDate, Minor>();
  let spent = 0;
  let fixedSpent = 0;
  for (const row of rowsIn(books, period.start, period.end)) {
    if (!row.parts.length) continue;
    byDay.set(row.date, (byDay.get(row.date) ?? 0) + row.spent);
    spent += row.spent;
    if (row.recurring) fixedSpent += row.spent;
  }
  const current = today >= period.start && today <= period.end;
  const reserved = current ? (opts.reserved ?? 0) : 0;
  const forecast = forecastMonthEnd({ spent, fixedSpent, reserved, limit: opts.limit ?? null, period, today });
  const actual: ForecastReport['actual'] = [];
  let run = 0;
  for (let d = period.start; d <= through; d = addDays(d, 1)) {
    run += byDay.get(d) ?? 0;
    actual.push({ date: d, cumulative: run });
  }
  const projection: ForecastReport['projection'] = current && forecast.reliable && actual.length ? [actual[actual.length - 1], { date: period.end, cumulative: forecast.projected }] : [];
  let summary: string;
  if (!current) summary = `${books.say(spent)} was spent in this period.`;
  else if (!forecast.reliable) summary = `${books.say(spent)} spent so far. Needs about five days of spending to forecast.`;
  else {
    const over = forecast.overBy;
    summary = `At this pace you'll end near ${books.say(forecast.projected)}${over === null ? '' : `, ${books.say(Math.abs(over))} ${over > 0 ? 'over' : 'under'} what you have`}.`;
  }
  return { period, spent, fixedSpent, forecast, actual, projection, limit: opts.limit ?? null, summary };
}

// ─── subscriptions per year ─────────────────────────────────────────────────

/** What one recurring payment costs in a year, whatever its schedule. */
export function annualCost(r: Pick<Recurring, 'amount' | 'freq' | 'interval'>): Minor {
  const every = Math.max(1, r.interval || 1);
  const perYear = r.freq === 'daily' ? 365 / every : r.freq === 'weekly' ? 52 / every : r.freq === 'monthly' ? 12 / every : 1 / every;
  return roundMinor(r.amount * perYear);
}

export interface SubscriptionYear {
  items: Array<{ id: string; name: string; perYear: Minor; perMonth: Minor }>;
  perYear: Minor;
  perMonth: Minor;
  summary: string;
}

/** Active subscriptions (not bills, EMIs or income), costliest first. */
export function subscriptionsPerYear(recurrings: Iterable<Recurring>, say: Say, extraKinds: Recurring['kind'][] = []): SubscriptionYear {
  const kinds = new Set<Recurring['kind']>(['subscription', ...extraKinds]);
  const items = [...recurrings]
    .filter((r) => !r.deleted_at && r.status === 'active' && kinds.has(r.kind))
    .map((r) => {
      const perYear = annualCost(r);
      return { id: r.id, name: r.name, perYear, perMonth: roundMinor(perYear / 12) };
    })
    .sort((a, b) => b.perYear - a.perYear || (a.name < b.name ? -1 : 1));
  const perYear = items.reduce((s, i) => s + i.perYear, 0);
  const summary = items.length ? `${plural(items.length, 'subscription')} cost ${say(perYear)} a year, ${say(roundMinor(perYear / 12))} a month.` : 'No active subscriptions.';
  return { items, perYear, perMonth: roundMinor(perYear / 12), summary };
}

// ─── trips ──────────────────────────────────────────────────────────────────

export interface GroupReport {
  groupId: string;
  count: number;
  /** My share, refunds netted. */
  mine: Minor;
  /** What the whole group spent (full amounts of the expenses logged to it). */
  group: Minor;
  from: LocalDate | null;
  to: LocalDate | null;
  /** Days from the first to the last expense, inclusive. */
  days: number;
  perDay: Minor;
  byCategory: CategorySlice[];
  byDay: Array<{ date: LocalDate; amount: Minor }>;
  summary: string;
}

/** A trip or group on its own terms: every expense logged to it, `exclude_from_budget` rows included. */
export function groupReport(books: Books, groupId: string, name = 'This trip'): GroupReport {
  const mine = books.rows.filter((r) => r.groupId === groupId && r.parts.length);
  const amounts = new Map<string | null, Minor>();
  const counts = new Map<string | null, number>();
  const byDay = new Map<LocalDate, Minor>();
  let total = 0;
  let group = 0;
  for (const row of mine) {
    group += row.gross;
    byDay.set(row.date, (byDay.get(row.date) ?? 0) + row.spent);
    total += row.spent;
    const seen = new Set<string | null>();
    for (const p of row.parts) {
      const top = topCategoryId(books, p.category_id);
      amounts.set(top, (amounts.get(top) ?? 0) + p.amount);
      if (!seen.has(top)) {
        seen.add(top);
        counts.set(top, (counts.get(top) ?? 0) + 1);
      }
    }
  }
  const positive = [...amounts.values()].filter((v) => v > 0).reduce((s, v) => s + v, 0);
  const byCategory: CategorySlice[] = [...amounts.entries()]
    .filter(([, v]) => v > 0)
    .map(([id, amount]) => {
      const info = categoryInfo(books, id);
      return { id, name: info.name, color: info.color, icon: info.icon, amount, share: positive > 0 ? amount / positive : 0, count: counts.get(id) ?? 0, hasChildren: false };
    })
    .sort((a, b) => b.amount - a.amount);
  const from = mine.length ? mine[0].date : null;
  const to = mine.length ? mine[mine.length - 1].date : null;
  const days = from && to ? diffDays(from, to) + 1 : 0;
  const perDay = days ? roundMinor(total / days) : 0;
  const summary = mine.length
    ? `${name} cost you ${books.say(total)}${group !== total ? ` of ${books.say(group)} the group spent` : ''}, about ${books.say(perDay)} a day over ${plural(days, 'day')}.`
    : `Nothing logged to ${name} yet.`;
  return {
    groupId,
    count: mine.length,
    mine: total,
    group,
    from,
    to,
    days,
    perDay,
    byCategory,
    byDay: [...byDay.entries()].map(([date, amount]) => ({ date, amount })).sort((a, b) => (a.date < b.date ? -1 : 1)),
    summary,
  };
}

// ─── recap and year in review ───────────────────────────────────────────────

export interface Recap {
  period: Period;
  spent: Minor;
  income: Minor;
  net: Minor;
  savingsRate: number | null;
  /** Spending in the period before this one, if there was any. */
  previousSpent: Minor | null;
  categories: CategorySlice[];
  compare: PeriodComparison;
  busiest: DayCell | null;
  topPayee: PayeeStat | null;
  count: number;
  summary: string;
}

/** The look back at one finished period: the monthly recap's data. */
export function recap(books: Books, period: Period, today: LocalDate, startDay: number): Recap {
  const spend = spendingByCategory(books, period.start, period.end);
  const flow = cashFlow(books, period.start, period.end);
  const days = heatmap(books, period.start, period.end);
  const payees = topPayees(books, period.start, period.end, 1);
  const compare = comparePeriods(books, period, today, startDay);
  const prev = shiftPeriod(period, -1, startDay);
  const prevSpend = cashFlow(books, prev.start, prev.end).spent;
  const previousSpent = prevSpend > 0 ? prevSpend : null;
  const parts = [`You spent ${books.say(flow.spent)} in ${fmtMonthKey(period.month)}.`];
  if (spend.slices[0]) parts.push(`${spend.slices[0].name} took the most.`);
  if (flow.savingsRate !== null && flow.net > 0) parts.push(`You kept ${Math.round(flow.savingsRate * 100)}% of what came in.`);
  return {
    period,
    spent: flow.spent,
    income: flow.income,
    net: flow.net,
    savingsRate: flow.savingsRate,
    previousSpent,
    categories: spend.slices,
    compare,
    busiest: days.busiest,
    topPayee: payees.items[0] ?? null,
    count: spend.count,
    summary: parts.join(' '),
  };
}

export interface YearReview {
  year: number;
  from: LocalDate;
  to: LocalDate;
  spent: Minor;
  income: Minor;
  net: Minor;
  savingsRate: number | null;
  months: MonthlySeries;
  highestMonth: SeriesPoint | null;
  lowestMonth: SeriesPoint | null;
  categories: CategorySlice[];
  topPayees: PayeeStat[];
  busiest: DayCell | null;
  busiestWeekday: WeekdayStat | null;
  count: number;
  activeDays: number;
  summary: string;
}

/** January to today (or December) of `year`, in calendar months. */
export function yearReview(books: Books, year: number, today: LocalDate): YearReview {
  const from = `${year}-01-01`;
  const endOfYear = `${year}-12-31`;
  const to = today < endOfYear ? today : endOfYear;
  const months = calendarYearSeries(books, year, today);
  const flow = cashFlow(books, from, to);
  const spend = spendingByCategory(books, from, to);
  const days = heatmap(books, from, to);
  const pattern = weekdayPattern(books, from, to);
  const payees = topPayees(books, from, to, 3);
  const withSpend = months.points.filter((p) => p.spent > 0);
  const highestMonth = withSpend.length ? withSpend.reduce((a, b) => (b.spent > a.spent ? b : a)) : null;
  const lowestFinished = withSpend.filter((p) => !p.partial);
  const lowestMonth = lowestFinished.length > 1 ? lowestFinished.reduce((a, b) => (b.spent < a.spent ? b : a)) : null;
  const summary = flow.spent > 0 ? `You spent ${books.say(flow.spent)} in ${year}${spend.slices[0] ? `, most of it on ${spend.slices[0].name}` : ''}.` : `Nothing logged in ${year} yet.`;
  return {
    year,
    from,
    to,
    spent: flow.spent,
    income: flow.income,
    net: flow.net,
    savingsRate: flow.savingsRate,
    months,
    highestMonth,
    lowestMonth,
    categories: spend.slices,
    topPayees: payees.items,
    busiest: days.busiest,
    busiestWeekday: pattern.busiestWeekday,
    count: spend.count,
    activeDays: days.activeDays,
    summary,
  };
}

// ─── the Home insight ───────────────────────────────────────────────────────

/** One sentence about the biggest change from usual, or null when nothing is worth saying. */
export function homeInsight(books: Books, period: Period, today: LocalDate, startDay: number): { text: string; category: CategoryChange } | null {
  const c = comparePeriods(books, period, today, startDay);
  if (!c.largest) return null;
  return { text: c.summary, category: c.largest };
}
