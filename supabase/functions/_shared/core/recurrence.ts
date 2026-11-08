// Recurring rules: bills, subscriptions, income, EMIs, SIPs and transfers. Pure and
// dependency-free; `today` is always passed in and money is integer minor units.
//
// How a schedule works
// - Occurrence k (k = 0, 1, 2, …) is computed from the anchor date every time, never chained
//   from the previous one, so a rule on the 31st lands on 30 Apr and 28/29 Feb and returns to the
//   31st the month after. Yearly rules on 29 Feb land on 28 Feb in common years.
// - `day_rule: 'last'` always means the last day of the month (monthly and yearly rules).
// - `next_due` is the first occurrence not yet paid or skipped. Paying (or skipping) moves it to
//   the next occurrence; past `ends_on` the rule is ended (status cancelled, next_due one day past
//   the end, so nothing is ever due again).
// - A free trial: nothing is charged before `trial_ends_on`.
// - Money a rule will take only counts against the budget when it will post as spending (an
//   expense); EMIs and SIPs that move money into a loan or investment account are transfers.

import type { Currency, LocalDate, Minor, Recurring, RecurringKind, Transaction, TxnKind, TxnSource } from './types.ts';
import type { Period } from './dates.ts';
import { addDays, addMonths, daysInMonth, diffDays, parts, ymd } from './dates.ts';
import { payeeKey } from './text.ts';
import { convert, roundMinor } from './money.ts';

export type RuleShape = Pick<Recurring, 'freq' | 'interval' | 'anchor_date' | 'day_rule' | 'ends_on'>;

type Live = { deleted_at: string | null };

/** Hard stop for loops over occurrences (a daily rule over ten years is 3,650). */
const MAX_STEPS = 5000;

// ─── occurrences ────────────────────────────────────────────────────────────

const stepMonths = (r: RuleShape) => (r.freq === 'yearly' ? 12 : 1) * Math.max(1, r.interval);
const stepDays = (r: RuleShape) => (r.freq === 'weekly' ? 7 : 1) * Math.max(1, r.interval);
const byMonth = (r: RuleShape) => r.freq === 'monthly' || r.freq === 'yearly';

function lastOfMonth(date: LocalDate): LocalDate {
  const [y, m] = parts(date);
  return ymd(y, m, daysInMonth(date));
}

/** Occurrence `k` (0 = the anchor itself, before the end date is applied). */
export function occurrence(rule: RuleShape, k: number): LocalDate {
  if (byMonth(rule)) {
    const d = addMonths(rule.anchor_date, k * stepMonths(rule));
    return rule.day_rule === 'last' ? lastOfMonth(d) : d;
  }
  return addDays(rule.anchor_date, k * stepDays(rule));
}

/** Smallest k whose occurrence is on or after `from`. */
function indexFrom(rule: RuleShape, from: LocalDate): number {
  if (from <= occurrence(rule, 0)) return 0;
  let k: number;
  if (byMonth(rule)) {
    const [ay, am] = parts(rule.anchor_date);
    const [fy, fm] = parts(from);
    k = Math.max(0, Math.floor(((fy - ay) * 12 + (fm - am)) / stepMonths(rule)) - 1);
  } else {
    k = Math.max(0, Math.ceil(diffDays(rule.anchor_date, from) / stepDays(rule)) - 1);
  }
  for (let i = 0; i < 4 && occurrence(rule, k) < from; i++) k++;
  return k;
}

/** Up to `count` occurrences on or after `from`, stopping at `ends_on`. */
export function nextDates(rule: RuleShape, from: LocalDate, count: number): LocalDate[] {
  const out: LocalDate[] = [];
  for (let k = indexFrom(rule, from), i = 0; out.length < count && i < MAX_STEPS; k++, i++) {
    const d = occurrence(rule, k);
    if (rule.ends_on && d > rule.ends_on) break;
    if (d >= from) out.push(d);
  }
  return out;
}

/** Every occurrence in [from, to], both inclusive. */
export function datesBetween(rule: RuleShape, from: LocalDate, to: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  if (to < from) return out;
  for (let k = indexFrom(rule, from), i = 0; i < MAX_STEPS; k++, i++) {
    const d = occurrence(rule, k);
    if (d > to || (rule.ends_on && d > rule.ends_on)) break;
    out.push(d);
  }
  return out;
}

/** The first occurrence strictly after `date`, or null when the rule has ended by then. */
export function nextAfter(rule: RuleShape, date: LocalDate): LocalDate | null {
  return nextDates(rule, addDays(date, 1), 1)[0] ?? null;
}

/** Where `next_due` should start for a new or rescheduled rule: the first occurrence from `today`. */
export function firstDueFrom(rule: RuleShape, today: LocalDate): LocalDate | null {
  return nextDates(rule, today, 1)[0] ?? null;
}

// ─── state of a rule ────────────────────────────────────────────────────────

export const OUTFLOW_KINDS: readonly RecurringKind[] = ['bill', 'subscription', 'emi', 'sip', 'transfer'];

export const KIND_LABEL: Record<RecurringKind, string> = {
  bill: 'Bill',
  subscription: 'Subscription',
  income: 'Income',
  emi: 'EMI',
  sip: 'SIP',
  transfer: 'Transfer',
};

export const isLiveRule = (r: Recurring): boolean => !r.deleted_at && r.status === 'active' && !isEnded(r);

/** Past its end date: nothing more will ever fall due. */
export const isEnded = (r: Pick<Recurring, 'ends_on' | 'next_due'>): boolean => !!r.ends_on && r.next_due > r.ends_on;

/** What a payment of this rule records: income, a transfer between two of your accounts, or an expense. */
export function postsAs(r: Pick<Recurring, 'kind' | 'to_account_id'>): TxnKind {
  if (r.kind === 'income') return 'income';
  if ((r.kind === 'transfer' || r.kind === 'sip' || r.kind === 'emi') && r.to_account_id) return 'transfer';
  return 'expense';
}

/** True when paying this rule counts as spending, so it is reserved out of the budget. */
export const countsAsSpending = (r: Pick<Recurring, 'kind' | 'to_account_id'>): boolean => postsAs(r) === 'expense';

/** The key that makes posting one occurrence idempotent (the transactions_dedupe unique index). */
export const recurringDedupeKey = (id: string, due: LocalDate): string => `recurring:${id}:${due}`;

/** Occurrences still to pay: on or after next_due, and not inside a free trial. */
function payable(r: Recurring, d: LocalDate): boolean {
  return d >= r.next_due && (!r.trial_ends_on || d >= r.trial_ends_on);
}

export interface ObligationOptions {
  /** `recurringDedupeKey`s of occurrences already recorded (a transaction carries the key or links the rule). */
  paid?: ReadonlySet<string>;
  /** Only rules in this currency count (amounts are not converted). Default: all. */
  currency?: Currency;
}

/**
 * Bills, subscriptions and EMIs still to pay in `period` that will count as spending, as of
 * `fromDate`. Occurrences inside the period from each rule's next_due count, overdue ones
 * included (they are still unpaid); a closed period has nothing left (0).
 */
export function obligationsIn(recurrings: Iterable<Recurring>, period: Period, fromDate: LocalDate, opts: ObligationOptions = {}): Minor {
  if (fromDate > period.end) return 0;
  let total = 0;
  for (const r of recurrings) {
    if (!isLiveRule(r) || !countsAsSpending(r)) continue;
    if (opts.currency && r.currency !== opts.currency) continue;
    for (const d of datesBetween(r, period.start, period.end)) {
      if (!payable(r, d)) continue;
      if (opts.paid?.has(recurringDedupeKey(r.id, d))) continue;
      total += r.amount;
    }
  }
  return total;
}

/**
 * The occurrences already recorded, from transactions linked to a rule. A transaction counts for
 * the occurrence named in its dedupe key, else for the rule's occurrence nearest its date (within
 * half a cycle), so a bill logged by hand a day early still counts as paid.
 */
export function paidOccurrences(
  txns: Iterable<Pick<Transaction, 'id' | 'recurring_id' | 'dedupe_key' | 'deleted_at'>>,
  dateOf: (id: string) => LocalDate | undefined,
  rules: ReadonlyMap<string, Recurring>,
): Set<string> {
  const out = new Set<string>();
  for (const t of txns) {
    if (t.deleted_at || !t.recurring_id) continue;
    if (t.dedupe_key?.startsWith('recurring:')) {
      out.add(t.dedupe_key);
      continue;
    }
    const r = rules.get(t.recurring_id);
    const date = dateOf(t.id);
    if (!r || !date) continue;
    const near = nearestOccurrence(r, date);
    if (near) out.add(recurringDedupeKey(r.id, near));
  }
  return out;
}

function nearestOccurrence(r: RuleShape, date: LocalDate): LocalDate | null {
  const half = Math.max(1, Math.floor(cycleDays(r) / 2));
  const candidates = datesBetween(r, addDays(date, -half), addDays(date, half));
  let best: LocalDate | null = null;
  for (const d of candidates) if (best === null || Math.abs(diffDays(date, d)) < Math.abs(diffDays(date, best))) best = d;
  return best;
}

/** Approximate days between occurrences (for tolerances and catch-up limits). */
export function cycleDays(r: Pick<RuleShape, 'freq' | 'interval'>): number {
  const n = Math.max(1, r.interval);
  if (r.freq === 'daily') return n;
  if (r.freq === 'weekly') return 7 * n;
  if (r.freq === 'monthly') return Math.round(30.44 * n);
  return Math.round(365.25 * n);
}

// ─── upcoming ───────────────────────────────────────────────────────────────

export interface UpcomingItem {
  recurring: Recurring;
  date: LocalDate;
  /** 'due': a payment; 'trial': the free trial ends (the first charge follows). */
  type: 'due' | 'trial';
  /** Days from `today` (negative = overdue). */
  inDays: number;
}

/**
 * What falls due between `from` and `to` (inclusive) as of `today`: each live rule's payable
 * occurrences, overdue ones first (at most `maxOverdue` per rule), and trials ending in the window.
 * A trial that ends on the same day as the first charge shows once, as the trial.
 */
export function upcoming(
  recurrings: Iterable<Recurring>,
  from: LocalDate,
  to: LocalDate,
  today: LocalDate,
  opts: { kinds?: readonly RecurringKind[]; paid?: ReadonlySet<string>; maxOverdue?: number } = {},
): UpcomingItem[] {
  const out: UpcomingItem[] = [];
  const maxOverdue = opts.maxOverdue ?? 3;
  for (const r of recurrings) {
    if (!isLiveRule(r) || (opts.kinds && !opts.kinds.includes(r.kind))) continue;
    const trial = r.trial_ends_on && r.trial_ends_on >= from && r.trial_ends_on <= to && r.trial_ends_on >= today ? r.trial_ends_on : null;
    if (trial) out.push({ recurring: r, date: trial, type: 'trial', inDays: diffDays(today, trial) });
    // Overdue occurrences before the window still matter when the window starts today.
    const start = from <= today && r.next_due < from ? r.next_due : from;
    let overdue = 0;
    for (const d of datesBetween(r, start, to)) {
      if (!payable(r, d) || d === trial) continue;
      if (opts.paid?.has(recurringDedupeKey(r.id, d))) continue;
      if (d < from && ++overdue > maxOverdue) continue;
      out.push({ recurring: r, date: d, type: 'due', inDays: diffDays(today, d) });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.recurring.amount - a.recurring.amount || a.recurring.name.localeCompare(b.recurring.name));
}

// ─── paying, skipping, rescheduling ─────────────────────────────────────────

/** The change to a rule once the occurrence on `due` is paid or skipped. */
export function afterOccurrence(rule: Recurring, due: LocalDate): Pick<Recurring, 'next_due'> & Partial<Pick<Recurring, 'status'>> {
  const next = nextAfter(rule, due);
  if (next) return { next_due: next };
  // Ended: keep the row (history links to it) with nothing ever due again.
  return { next_due: addDays(rule.ends_on ?? due, 1), status: 'cancelled' };
}

export interface AutoPostPlan {
  /** Occurrences to record now, oldest first (free-trial ones are advanced past, not recorded). */
  post: LocalDate[];
  /** The rule's change once they are recorded; null when nothing is due yet. */
  patch: (Pick<Recurring, 'next_due'> & Partial<Pick<Recurring, 'status'>>) | null;
}

/**
 * What an auto-post rule should record at wall-clock `now` (owner's timezone): every occurrence
 * from next_due that is before today, plus today's once `postAt` (minutes after midnight) has
 * passed. At most `max` per run, so a long outage catches up over a few ticks.
 */
export function autoPostPlan(rule: Recurring, now: { date: LocalDate; minutes: number }, postAt: number, max = 12): AutoPostPlan {
  if (!rule.auto_post || !isLiveRule(rule)) return { post: [], patch: null };
  const ready = (d: LocalDate) => d < now.date || (d === now.date && now.minutes >= postAt);
  const reached: LocalDate[] = [];
  for (let d: LocalDate | null = rule.next_due; d && ready(d) && reached.length < max; d = nextAfter(rule, d)) {
    if (rule.ends_on && d > rule.ends_on) break;
    reached.push(d);
  }
  if (!reached.length) return { post: [], patch: null };
  return { post: reached.filter((d) => !rule.trial_ends_on || d >= rule.trial_ends_on), patch: afterOccurrence(rule, reached[reached.length - 1]) };
}

export interface PostingOptions {
  /** ISO instant the payment is recorded at. */
  occurredAt: string;
  baseCurrency: Currency;
  /** Rule currency × rate = base currency. Required when the rule isn't in the base currency: `postingFor` throws without it. */
  fxRate?: number;
  source: TxnSource;
  needsReview?: boolean;
}

export type Posting = Omit<Transaction, 'id' | 'user_id' | 'deleted_at' | 'created_at' | 'updated_at'>;

/** The transaction that records one occurrence. Every column is filled. */
export function postingFor(rule: Recurring, due: LocalDate, o: PostingOptions): Posting {
  const kind = postsAs(rule);
  // A foreign rule needs a real rate: defaulting to 1 would book $10 as ₹10.00.
  if (rule.currency !== o.baseCurrency && !(typeof o.fxRate === 'number' && Number.isFinite(o.fxRate) && o.fxRate > 0)) {
    throw new RangeError(`postingFor needs fxRate to post a ${rule.currency} rule in ${o.baseCurrency}.`);
  }
  const rate = rule.currency === o.baseCurrency ? 1 : (o.fxRate as number);
  const amountBase = rule.currency === o.baseCurrency ? rule.amount : convert(rule.amount, rate, rule.currency, o.baseCurrency);
  return {
    kind,
    amount: rule.amount,
    currency: rule.currency,
    fx_rate: rate,
    amount_base: amountBase,
    account_id: rule.account_id,
    to_account_id: kind === 'transfer' ? rule.to_account_id : null,
    to_amount: null,
    category_id: kind === 'transfer' ? null : rule.category_id,
    payee_id: rule.payee_id,
    payee: rule.name,
    mode_id: rule.mode_id,
    occurred_at: o.occurredAt,
    note: null,
    tags: [],
    status: 'cleared',
    needs_review: o.needsReview ?? false,
    source: o.source,
    recurring_id: rule.id,
    goal_id: null,
    group_id: null,
    paid_by_person_id: null,
    my_share: null,
    exclude_from_budget: false,
    dedupe_key: recurringDedupeKey(rule.id, due),
    meta: { due },
  };
}

// ─── costs and prices ───────────────────────────────────────────────────────

/** What a rule costs per month on average (a 28-day plan is a little over one charge a month). */
export function monthlyCost(r: Pick<Recurring, 'amount' | 'freq' | 'interval'>): Minor {
  const n = Math.max(1, r.interval);
  if (r.freq === 'daily') return roundMinor((r.amount * 365) / (12 * n));
  if (r.freq === 'weekly') return roundMinor((r.amount * 365) / (7 * 12 * n));
  if (r.freq === 'monthly') return roundMinor(r.amount / n);
  return roundMinor(r.amount / (12 * n));
}

/** What a rule costs per year. */
export function yearlyCost(r: Pick<Recurring, 'amount' | 'freq' | 'interval'>): Minor {
  const n = Math.max(1, r.interval);
  if (r.freq === 'daily') return roundMinor((r.amount * 365) / n);
  if (r.freq === 'weekly') return roundMinor((r.amount * 365) / (7 * n));
  if (r.freq === 'monthly') return roundMinor((r.amount * 12) / n);
  return roundMinor(r.amount / n);
}

/** Live subscriptions in `currency`: how many, and what they cost a month and a year together. */
export function subscriptionTotals(recurrings: Iterable<Recurring>, currency: Currency): { count: number; monthly: Minor; yearly: Minor } {
  let count = 0;
  let monthly = 0;
  let yearly = 0;
  for (const r of recurrings) {
    if (!isLiveRule(r) || r.kind !== 'subscription' || r.currency !== currency) continue;
    count++;
    monthly += monthlyCost(r);
    yearly += yearlyCost(r);
  }
  return { count, monthly, yearly };
}

export interface PriceChange {
  from: Minor;
  to: Minor;
  /** Positive = dearer. */
  delta: Minor;
  /** Whole percent, rounded. */
  percent: number;
  /** When the old price was last recorded. */
  since: LocalDate;
}

/** The latest price change of a rule (price_history holds earlier prices), or null. */
export function priceChange(rule: Pick<Recurring, 'amount' | 'price_history'>): PriceChange | null {
  const history = (rule.price_history ?? []).filter((h) => h && typeof h.amount === 'number' && h.amount > 0);
  if (!history.length) return null;
  const last = history.reduce((a, b) => (b.on >= a.on ? b : a));
  if (last.amount === rule.amount) return null;
  const delta = rule.amount - last.amount;
  return { from: last.amount, to: rule.amount, delta, percent: Math.round((delta * 100) / last.amount), since: last.on };
}

/** The columns to write when a rule's amount changes: the old price goes into the history (last 12 kept). */
export function withNewAmount(rule: Pick<Recurring, 'amount' | 'price_history'>, amount: Minor, today: LocalDate): Pick<Recurring, 'amount' | 'price_history'> {
  if (amount === rule.amount) return { amount, price_history: rule.price_history ?? [] };
  const history = [...(rule.price_history ?? []), { on: today, amount: rule.amount }].slice(-12);
  return { amount, price_history: history };
}

/**
 * The amount the last few payments of a rule actually came to, when it differs from the rule's
 * amount in every one of them (a quiet price rise). Null when they agree or there are fewer than 2.
 */
export function paidAmountDrift(rule: Pick<Recurring, 'id' | 'amount'>, txns: Iterable<Pick<Transaction, 'recurring_id' | 'amount' | 'occurred_at' | 'deleted_at'>>): Minor | null {
  const recent = [...txns]
    .filter((t) => !t.deleted_at && t.recurring_id === rule.id)
    .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))
    .slice(0, 2);
  if (recent.length < 2) return null;
  if (recent.some((t) => t.amount === rule.amount) || recent[0].amount !== recent[1].amount) return null;
  return recent[0].amount;
}

// ─── detection ──────────────────────────────────────────────────────────────

export interface DetectInput {
  id: string;
  date: LocalDate;
  /** Base currency, positive. */
  amount: Minor;
  payee: string | null;
  payee_id: string | null;
  kind: TxnKind;
  category_id: string | null;
  account_id: string | null;
  mode_id: string | null;
  recurring_id: string | null;
}

export interface Detected {
  /** Stable id of the suggestion (the payee key): what a dismissal remembers. */
  key: string;
  name: string;
  payee_id: string | null;
  kind: RecurringKind;
  amount: Minor;
  freq: Recurring['freq'];
  interval: number;
  /** The latest payment: the anchor of the suggested rule. */
  last: LocalDate;
  next: LocalDate;
  count: number;
  category_id: string | null;
  account_id: string | null;
  mode_id: string | null;
  /** 0–1: how regular the dates and amounts are. */
  confidence: number;
  txnIds: string[];
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

const mode = <T>(xs: T[]): T | null => {
  const counts = new Map<T, number>();
  let best: T | null = null;
  let top = 0;
  for (const x of xs) {
    const c = (counts.get(x) ?? 0) + 1;
    counts.set(x, c);
    if (c > top) {
      top = c;
      best = x;
    }
  }
  return best;
};

interface Cadence {
  freq: Recurring['freq'];
  interval: number;
  days: number;
  tolerance: number;
}

const CADENCES: Cadence[] = [
  { freq: 'weekly', interval: 1, days: 7, tolerance: 1 },
  { freq: 'weekly', interval: 2, days: 14, tolerance: 2 },
  { freq: 'daily', interval: 28, days: 28, tolerance: 1 },
  { freq: 'monthly', interval: 1, days: 30, tolerance: 4 },
  { freq: 'monthly', interval: 3, days: 91, tolerance: 7 },
  { freq: 'monthly', interval: 6, days: 182, tolerance: 10 },
  { freq: 'yearly', interval: 1, days: 365, tolerance: 12 },
];

/** Same day of the month every time (±3 days, months ending early allowed for). */
function steadyDayOfMonth(dates: LocalDate[]): boolean {
  const days = dates.map((d) => parts(d)[2]);
  const ref = median(days);
  return days.every((d, i) => Math.abs(d - ref) <= 3 || (ref > 27 && d >= daysInMonth(dates[i]) - 1));
}

/**
 * The payee a payment belongs to for detection: the first word of its payee key when that is
 * distinctive enough ("SPOTIFY*Premium" and "Spotify" are one payee), else the first two words.
 */
export function detectKey(name: string): string {
  const words = payeeKey(name).split(' ').filter(Boolean);
  if (!words.length) return '';
  return words[0].length >= 4 || words.length === 1 ? words[0] : words.slice(0, 2).join(' ');
}

/**
 * Payees paid at a regular cadence with similar amounts: "Looks like a subscription: Spotify
 * ₹119/mo". Needs at least 3 payments (2 for yearly), the latest not too long ago, at least 75% of
 * the gaps on the cadence and 75% of the amounts within 15% of the usual one. Payees already
 * covered by a rule, or dismissed (`dismissed` holds suggestion keys), are left out.
 */
export function detectRecurring(
  txns: Iterable<DetectInput>,
  opts: { today: LocalDate; existing?: Iterable<Recurring>; dismissed?: ReadonlySet<string> },
): Detected[] {
  const covered = new Set<string>();
  const coveredPayees = new Set<string>();
  for (const r of opts.existing ?? []) {
    if ((r as Live).deleted_at || r.status === 'cancelled') continue;
    covered.add(detectKey(r.name));
    if (r.payee_id) coveredPayees.add(r.payee_id);
  }

  const groups = new Map<string, DetectInput[]>();
  for (const t of txns) {
    if (t.kind !== 'expense' && t.kind !== 'income') continue;
    if (!t.payee || t.amount <= 0) continue;
    const key = detectKey(t.payee);
    if (!key) continue;
    const gk = `${t.kind}:${key}`;
    const list = groups.get(gk);
    if (list) list.push(t);
    else groups.set(gk, [t]);
  }

  const out: Detected[] = [];
  for (const [gk, list] of groups) {
    const key = gk.slice(gk.indexOf(':') + 1);
    if (opts.dismissed?.has(key) || covered.has(key)) continue;
    if (list.some((t) => t.recurring_id || (t.payee_id && coveredPayees.has(t.payee_id)))) continue;
    // One payment per day at most (a refund-and-repay on one day is one event).
    const byDay = new Map<LocalDate, DetectInput>();
    for (const t of list) if (!byDay.has(t.date) || byDay.get(t.date)!.amount < t.amount) byDay.set(t.date, t);
    const items = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
    if (items.length < 2) continue;

    const gaps = items.slice(1).map((t, i) => diffDays(items[i].date, t.date));
    const g = median(gaps);
    const dates = items.map((t) => t.date);
    let cadence = CADENCES.find((c) => Math.abs(g - c.days) <= c.tolerance) ?? null;
    if (!cadence) continue;
    // 28 to 31 days apart: a calendar month when the day of the month holds, else a 28-day plan.
    if (cadence.days === 28 || cadence.days === 30) {
      cadence = steadyDayOfMonth(dates) ? CADENCES[3] : Math.abs(g - 28) <= 1 ? CADENCES[2] : null;
      if (!cadence) continue;
    }
    const minCount = cadence.freq === 'yearly' ? 2 : 3;
    if (items.length < minCount) continue;
    const onBeat = gaps.filter((x) => Math.abs(x - cadence!.days) <= cadence!.tolerance + (cadence!.freq === 'monthly' ? 2 : 0)).length / gaps.length;
    if (onBeat < 0.75) continue;

    const amounts = items.map((t) => t.amount);
    const usual = median(amounts);
    const similar = amounts.filter((a) => Math.abs(a - usual) * 100 <= usual * 15).length / amounts.length;
    if (similar < 0.75) continue;

    const last = items[items.length - 1];
    // Still going: the latest payment is within one and a half cycles of today.
    if (diffDays(last.date, opts.today) > cadence.days * 1.5 + cadence.tolerance) continue;

    const rule: RuleShape = { freq: cadence.freq, interval: cadence.interval, anchor_date: last.date, day_rule: 'same', ends_on: null };
    // The next expected payment from today (a pattern whose date just passed rolls forward).
    const next = nextDates(rule, opts.today > last.date ? opts.today : addDays(last.date, 1), 1)[0] ?? last.date;
    const confidence = Math.round(Math.min(1, onBeat * similar * Math.min(1, items.length / 6 + 0.4)) * 100) / 100;
    const recentAmount = Math.abs(last.amount - usual) * 100 <= usual * 15 ? last.amount : usual;
    out.push({
      key,
      name: last.payee!.trim(),
      payee_id: last.payee_id,
      kind: last.kind === 'income' ? 'income' : cadence.days <= 31 || cadence.freq === 'yearly' ? 'subscription' : 'bill',
      amount: recentAmount,
      freq: cadence.freq,
      interval: cadence.interval,
      last: last.date,
      next,
      count: items.length,
      category_id: mode(items.map((t) => t.category_id)),
      account_id: mode(items.map((t) => t.account_id)),
      mode_id: mode(items.map((t) => t.mode_id)),
      confidence,
      txnIds: items.map((t) => t.id),
    });
  }
  return out.sort((a, b) => b.confidence - a.confidence || b.amount - a.amount);
}

// ─── words ──────────────────────────────────────────────────────────────────

/** "Every month", "Every 2 weeks", "Every 28 days", "Last day of every month", "Every year". */
export function cadenceLabel(r: Pick<Recurring, 'freq' | 'interval' | 'day_rule'>): string {
  const n = Math.max(1, r.interval);
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r.freq];
  const base = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (r.day_rule === 'last' && (r.freq === 'monthly' || r.freq === 'yearly')) return n === 1 && r.freq === 'monthly' ? 'Last day of every month' : `${base}, last day of the month`;
  return base;
}

/** "/mo", "/wk", "/yr", "/28 days": a compact suffix after an amount. */
export function perLabel(r: Pick<Recurring, 'freq' | 'interval'>): string {
  const n = Math.max(1, r.interval);
  if (n === 1) return { daily: '/day', weekly: '/wk', monthly: '/mo', yearly: '/yr' }[r.freq];
  return `/${n} ${{ daily: 'days', weekly: 'wks', monthly: 'mo', yearly: 'yrs' }[r.freq]}`;
}
