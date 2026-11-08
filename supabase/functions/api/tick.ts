// Runs every minute (pg_cron → pg_net, see the tick migration). Two jobs:
//
// 1. Recurring auto-post. Rules with auto_post on record each occurrence as a transaction at the
//    owner's reminder time (profile.settings.reminder_time, default 09:00, in their timezone).
//    Idempotent twice over: the transaction carries dedupe_key 'recurring:<id>:<date>' (a unique
//    index, so a second insert is rejected and treated as done), and next_due only moves forward
//    with a compare-and-set on its old value, so overlapping or repeated ticks never post twice
//    and a crash between the two steps heals on the next tick.
//
// 2. Notifications. For each user with a subscribed device, works out which notifications are
//    due and sends each one once. Adding a kind (budget alerts, low balance, digests): write a
//    NotificationKind and add it to NOTIFICATION_KINDS. A kind only decides what is due right
//    now and gives each message a stable key; claiming the key, sending and pruning dead devices
//    happen here for all kinds.

import { adminClient, json, safeEqual, secret, serverError, vapidKeys, type Admin } from '../_shared/server.ts';
import { sendPush, type PushTarget } from '../_shared/webpush.ts';
import { APP_URL } from '../_shared/config.ts';
import {
  addDays,
  clock,
  fromUtc,
  isValidTimeZone,
  localDateOf,
  minutes,
  normalizeTime,
  periodOf,
  shiftPeriod,
  zonedNow,
  zonedToUtc,
  type ZonedNow,
} from '../_shared/core/dates.ts';
import { formatMoney, moneyParts } from '../_shared/core/money.ts';
import { autoPostPlan, postingFor } from '../_shared/core/recurrence.ts';
import { goalProgress } from '../_shared/core/goals.ts';
import { evaluateBudgets, indexSpend } from '../_shared/core/budget.ts';
import { cardCycle, type CardCycle } from '../_shared/core/creditcard.ts';
import { accountBalances, incomeOf, linesByTxn, spendParts } from '../_shared/core/ledger.ts';
import {
  billNotices,
  budgetNotices,
  captureNotices,
  cardDueNotices,
  dailyNudgeNotice,
  DEFAULT_DAILY_NUDGE_AT,
  DEFAULT_LOW_BALANCE,
  DEFAULT_REMIND_AT,
  goalNotices,
  GOAL_REMIND_DAYS,
  iouCandidates,
  iouNotices,
  lowBalanceNotices,
  monthlyRecapNotice,
  quietHoursOf,
  weeklyDigestNotice,
  type Notice,
  type NoticeOptions,
} from '../_shared/core/notifications.ts';
import { personBalances } from '../_shared/core/people.ts';
import type {
  Account,
  Budget,
  BudgetOverride,
  Category,
  Goal,
  GoalMove,
  Minor,
  NumberFormat,
  Recurring,
  Settlement,
  Share,
  Transaction,
  TransactionLine,
} from '../_shared/core/types.ts';

/** The slice of a user's profile a notification kind may rely on. */
export interface TickProfile {
  id: string;
  /** IANA timezone; every "due today / at 9am" decision is made in this zone. */
  timezone: string;
  base_currency: string;
  month_start_day: number;
  number_format?: NumberFormat;
  settings: Record<string, unknown>;
}

export interface TickContext {
  admin: Admin;
  userId: string;
  profile: TickProfile;
  /** Wall-clock date and minute-of-day in the user's timezone. */
  now: ZonedNow;
  nowMs: number;
  /** Keys already sent in the last few days. Skip these to avoid needless work. */
  sent: ReadonlySet<string>;
}

export interface DueNotification {
  /**
   * Unique per notification and per occurrence, for example `budget:<id>:<period>:80`.
   * It is the dedupe key in notification_log (user_id, key), so a restart or an
   * overlapping tick can never send the same message twice.
   */
  key: string;
  title: string;
  body: string;
  /** In-app path the tap opens. */
  url: string;
  /** Replaces an earlier notification with the same tag on the device. */
  tag: string;
  /** App badge count, if this kind wants to set one. */
  badge?: number;
  /** Seconds the push service may hold it for an offline device. Default 6 hours. */
  ttl?: number;
}

/** Decides what is due for one user right now. Must be pure of side effects except reads. */
export type NotificationKind = (ctx: TickContext) => Promise<DueNotification[]>;

// ─── settings the owner controls ────────────────────────────────────────────

const zoneOf = (p: Pick<TickProfile, 'timezone'>) => (p.timezone && isValidTimeZone(p.timezone) ? p.timezone : 'Asia/Kolkata');

/** profile.settings.reminder_time ('HH:MM'): when reminders go out and auto-post rules record. */
export function remindAt(settings: Record<string, unknown>): number {
  const t = settings.reminder_time;
  if (typeof t !== 'string') return DEFAULT_REMIND_AT;
  try {
    return minutes(normalizeTime(t));
  } catch {
    return DEFAULT_REMIND_AT;
  }
}

/** profile.settings.daily_nudge_time ('HH:MM'): when the evening "log today?" nudge goes out. */
export function dailyNudgeAt(settings: Record<string, unknown>): number {
  const t = settings.daily_nudge_time;
  if (typeof t !== 'string') return DEFAULT_DAILY_NUDGE_AT;
  try {
    return minutes(normalizeTime(t));
  } catch {
    return DEFAULT_DAILY_NUDGE_AT;
  }
}

/** profile.settings.low_balance_threshold: integer minor units or per-account map. */
export function lowBalanceThreshold(settings: Record<string, unknown>): Minor | Readonly<Record<string, Minor>> {
  const raw = settings.low_balance_threshold;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw);
  if (typeof raw === 'object' && raw !== null) return raw as Readonly<Record<string, Minor>>;
  return DEFAULT_LOW_BALANCE;
}

function noticeOptions(ctx: Pick<TickContext, 'profile'> & { sent?: ReadonlySet<string> }): NoticeOptions {
  const s = ctx.profile.settings ?? {};
  // Lock screens are public: the owner can keep amounts out of notifications.
  const hide = s.hide_amounts_in_notifications === true;
  const format = ctx.profile.number_format ?? 'indian';
  return {
    remindAt: remindAt(s),
    dailyNudgeAt: dailyNudgeAt(s),
    quietHours: quietHoursOf(s),
    sent: ctx.sent,
    enabled: (s.notify ?? {}) as NoticeOptions['enabled'],
    money: (minor, currency) => (hide ? `${moneyParts(0, { currency, format }).symbol}••••` : formatMoney(minor, { currency, format })),
  };
}

const asDue = (n: Notice): DueNotification => ({ key: n.key, title: n.title, body: n.body, url: n.url, tag: n.tag });

// ─── notification kinds (wave E: bills, trials, goals, IOUs; wave I: budgets, low balance, card due, nudges, digests, captures) ───

/** Bills, subscriptions, EMIs and SIPs due soon, missed manual bills, and free trials ending. */
export const billsKind: NotificationKind = async (ctx) => {
  const { data, error } = await ctx.admin
    .from('recurrings')
    .select('*')
    .eq('user_id', ctx.userId)
    .eq('status', 'active')
    .is('deleted_at', null);
  if (error) throw error;
  return billNotices((data ?? []) as Recurring[], ctx.now, noticeOptions(ctx)).map(asDue);
};

/** Dated goals a week from their date and not reached yet. */
export const goalsKind: NotificationKind = async (ctx) => {
  const { data, error } = await ctx.admin
    .from('goals')
    .select('*')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null)
    .eq('archived', false)
    .gte('target_date', ctx.now.date)
    .lte('target_date', addDays(ctx.now.date, GOAL_REMIND_DAYS));
  if (error) throw error;
  const goals = (data ?? []) as Goal[];
  if (!goals.length) return [];
  const moves = await ctx.admin
    .from('goal_moves')
    .select('*')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null)
    .in('goal_id', goals.map((g) => g.id));
  if (moves.error) throw moves.error;
  // Account balances aren't rebuilt here (that needs every transaction); "to go" uses what's recorded.
  return goalNotices(goalProgress(goals, (moves.data ?? []) as GoalMove[]).values(), ctx.now, noticeOptions(ctx)).map(asDue);
};

/** Money lent or borrowed that is due back today, while it is still owed. */
export const iouKind: NotificationKind = async (ctx) => {
  const { data, error } = await ctx.admin.from('settlements').select('*').eq('user_id', ctx.userId).is('deleted_at', null).eq('due_on', ctx.now.date);
  if (error) throw error;
  const candidates = iouCandidates((data ?? []) as Settlement[], ctx.now.date);
  if (!candidates.length) return [];
  const people = [...new Set(candidates.map((s) => (s.kind === 'lend' ? s.to_person_id : s.from_person_id)!))];

  // Only these people's balances: their settlements, the expenses they paid, and their shares.
  const [settles, paidBy, shares, persons] = await Promise.all([
    ctx.admin.from('settlements').select('*').eq('user_id', ctx.userId).is('deleted_at', null),
    ctx.admin.from('transactions').select('*').eq('user_id', ctx.userId).is('deleted_at', null).in('paid_by_person_id', people),
    ctx.admin.from('shares').select('*').eq('user_id', ctx.userId).is('deleted_at', null).in('person_id', people),
    ctx.admin.from('people').select('id, name').eq('user_id', ctx.userId).in('id', people),
  ]);
  for (const r of [settles, paidBy, shares, persons]) if (r.error) throw r.error;
  const shareRows = (shares.data ?? []) as Share[];
  const txnIds = [...new Set(shareRows.map((s) => s.transaction_id))];
  let shared: Transaction[] = [];
  if (txnIds.length) {
    const res = await ctx.admin.from('transactions').select('*').eq('user_id', ctx.userId).is('deleted_at', null).in('id', txnIds);
    if (res.error) throw res.error;
    shared = (res.data ?? []) as Transaction[];
  }
  const balances = personBalances([...((paidBy.data ?? []) as Transaction[]), ...shared], shareRows, (settles.data ?? []) as Settlement[]);
  const names = new Map(((persons.data ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p]));
  return iouNotices(candidates, names, balances, ctx.now, noticeOptions(ctx)).map(asDue);
};

async function fetchUserRows<T>(
  admin: Admin,
  table: string,
  userId: string,
  applyFilter?: (query: any) => any,
): Promise<T[]> {
  const page = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += page) {
    let q = admin
      .from(table)
      .select('*')
      .eq('user_id', userId)
      .is('deleted_at', null);
    if (applyFilter) q = applyFilter(q);
    const { data, error } = await q
      .order('id', { ascending: true })
      .range(from, from + page - 1);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < page) break;
  }
  return out;
}

/** Budget 80% and 100% alerts in the current period. */
export const budgetsKind: NotificationKind = async (ctx) => {
  const { data: budgetRows, error: bErr } = await ctx.admin
    .from('budgets')
    .select('*')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null);
  if (bErr) throw bErr;
  const budgets = (budgetRows ?? []) as Budget[];
  if (!budgets.length) return [];

  const [overridesRes, catsRes, txns, lines] = await Promise.all([
    ctx.admin.from('budget_overrides').select('*').eq('user_id', ctx.userId).is('deleted_at', null),
    ctx.admin.from('categories').select('*').eq('user_id', ctx.userId).is('deleted_at', null),
    fetchUserRows<Transaction>(ctx.admin, 'transactions', ctx.userId),
    fetchUserRows<TransactionLine>(ctx.admin, 'transaction_lines', ctx.userId),
  ]);
  if (overridesRes.error) throw overridesRes.error;
  if (catsRes.error) throw catsRes.error;

  const tz = zoneOf(ctx.profile);
  const startDay = ctx.profile.month_start_day || 1;
  const period = periodOf(ctx.now.date, startDay);
  const categories = (catsRes.data ?? []) as Category[];
  const expenseCatIds = new Set(categories.filter((c) => c.kind === 'expense').map((c) => c.id));
  const isExpenseCategory = (id: string | null) => Boolean(id && expenseCatIds.has(id));
  const lineMap = linesByTxn(lines);
  const index = indexSpend(
    txns,
    (t) => localDateOf(t.occurred_at, tz),
    lineMap,
    isExpenseCategory,
    startDay,
  );
  const set = evaluateBudgets({
    budgets,
    overrides: (overridesRes.data ?? []) as BudgetOverride[],
    categories,
    index,
    period,
    today: ctx.now.date,
    startDay,
  });
  const evals = [...(set.overall ? [set.overall] : []), ...set.categories];
  const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
  return budgetNotices(evals, categoryNames, period, ctx.profile.base_currency || 'INR', ctx.now, noticeOptions(ctx)).map(asDue);
};

/** Low-balance alert on spending accounts (`cash`, `bank`, `wallet`, `upi_lite`). */
export const lowBalanceKind: NotificationKind = async (ctx) => {
  const { data: accRows, error: aErr } = await ctx.admin
    .from('accounts')
    .select('*')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null)
    .eq('archived', false);
  if (aErr) throw aErr;
  const accounts = (accRows ?? []) as Account[];
  if (!accounts.some((a) => ['cash', 'bank', 'wallet', 'upi_lite'].includes(a.type))) return [];

  const [txns, settles] = await Promise.all([
    fetchUserRows<Transaction>(ctx.admin, 'transactions', ctx.userId),
    fetchUserRows<Settlement>(ctx.admin, 'settlements', ctx.userId),
  ]);

  const balances = accountBalances(
    accounts,
    txns,
    settles,
    zoneOf(ctx.profile),
    ctx.profile.base_currency || 'INR',
  );
  return lowBalanceNotices(accounts, balances, ctx.now, {
    ...noticeOptions(ctx),
    threshold: lowBalanceThreshold(ctx.profile.settings ?? {}),
  }).map(asDue);
};

/** Credit-card statement due reminders via B's `cardCycle`. */
export const cardDueKind: NotificationKind = async (ctx) => {
  const { data: accRows, error: aErr } = await ctx.admin
    .from('accounts')
    .select('*')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null)
    .eq('archived', false)
    .eq('type', 'credit_card');
  if (aErr) throw aErr;
  const cards = (accRows ?? []) as Account[];
  if (!cards.length) return [];

  const [txns, settlements] = await Promise.all([
    fetchUserRows<Transaction>(ctx.admin, 'transactions', ctx.userId),
    fetchUserRows<Settlement>(ctx.admin, 'settlements', ctx.userId),
  ]);

  const tz = zoneOf(ctx.profile);
  const base = ctx.profile.base_currency || 'INR';
  const cycles = new Map<string, CardCycle>();
  for (const card of cards) {
    cycles.set(card.id, cardCycle(card, txns, ctx.now.date, tz, { base, settlements }));
  }
  return cardDueNotices(cards, cycles, ctx.now, noticeOptions(ctx)).map(asDue);
};

/** Daily "log today?" nudge at `daily_nudge_time` (default 21:00) only if nothing was logged today. */
export const dailyNudgeKind: NotificationKind = async (ctx) => {
  const opts = noticeOptions(ctx);
  if (!dailyNudgeNotice(false, ctx.now, opts).length) return [];
  const tz = zoneOf(ctx.profile);
  const startAt = zonedToUtc(ctx.now.date, '00:00', tz).toISOString();
  const endAt = zonedToUtc(addDays(ctx.now.date, 1), '00:00', tz).toISOString();
  const { data: txns, error } = await ctx.admin
    .from('transactions')
    .select('id')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null)
    .gte('occurred_at', startAt)
    .lt('occurred_at', endAt)
    .limit(1);
  if (error) throw error;
  const hasLoggedToday = Boolean(txns && txns.length > 0);
  return dailyNudgeNotice(hasLoggedToday, ctx.now, opts).map(asDue);
};

/** Weekly digest on Sunday (`weekday === 7`). */
export const weeklyDigestKind: NotificationKind = async (ctx) => {
  if (ctx.now.weekday !== 7) return [];
  const opts = noticeOptions(ctx);
  const tz = zoneOf(ctx.profile);
  const weekStart = addDays(ctx.now.date, -6);
  const weekEnd = ctx.now.date;
  const startAt = zonedToUtc(weekStart, '00:00', tz).toISOString();
  const endAt = zonedToUtc(addDays(weekEnd, 1), '00:00', tz).toISOString();

  const [txns, lines, catsRes] = await Promise.all([
    fetchUserRows<Transaction>(ctx.admin, 'transactions', ctx.userId, (q) =>
      q.gte('occurred_at', startAt).lt('occurred_at', endAt),
    ),
    fetchUserRows<TransactionLine>(ctx.admin, 'transaction_lines', ctx.userId),
    ctx.admin.from('categories').select('*').eq('user_id', ctx.userId).is('deleted_at', null),
  ]);
  if (catsRes.error) throw catsRes.error;

  const categories = (catsRes.data ?? []) as Category[];
  const expenseCatIds = new Set(categories.filter((c) => c.kind === 'expense').map((c) => c.id));
  const isExpenseCategory = (id: string | null) => Boolean(id && expenseCatIds.has(id));
  const catNames = new Map(categories.map((c) => [c.id, c.name]));
  const lineMap = linesByTxn(lines);

  let spent = 0;
  let count = 0;
  const byCat = new Map<string, Minor>();
  for (const t of txns) {
    if (t.deleted_at) continue;
    const d = localDateOf(t.occurred_at, tz);
    if (d < weekStart || d > weekEnd) continue;
    const parts = spendParts(t, lineMap.get(t.id), isExpenseCategory);
    if (!parts.length) continue;
    count++;
    for (const p of parts) {
      spent += p.amount;
      if (p.category_id) byCat.set(p.category_id, (byCat.get(p.category_id) ?? 0) + p.amount);
    }
  }
  if (spent <= 0 || count <= 0) return [];
  let topCategory: { name: string; amount: Minor } | null = null;
  for (const [catId, amount] of byCat) {
    const name = catNames.get(catId);
    if (name && amount > (topCategory?.amount ?? 0)) topCategory = { name, amount };
  }
  return weeklyDigestNotice(
    { weekStart, weekEnd, spent, count, topCategory, currency: ctx.profile.base_currency || 'INR' },
    ctx.now,
    opts,
  ).map(asDue);
};

/** Monthly recap on the first day of the new budget period. */
export const monthlyRecapKind: NotificationKind = async (ctx) => {
  const startDay = ctx.profile.month_start_day || 1;
  const current = periodOf(ctx.now.date, startDay);
  if (ctx.now.date !== current.start) return [];
  const prev = shiftPeriod(current, -1, startDay);
  const tz = zoneOf(ctx.profile);
  const startAt = zonedToUtc(prev.start, '00:00', tz).toISOString();
  const endAt = zonedToUtc(addDays(prev.end, 1), '00:00', tz).toISOString();

  const [txns, lines, catsRes] = await Promise.all([
    fetchUserRows<Transaction>(ctx.admin, 'transactions', ctx.userId, (q) =>
      q.gte('occurred_at', startAt).lt('occurred_at', endAt),
    ),
    fetchUserRows<TransactionLine>(ctx.admin, 'transaction_lines', ctx.userId),
    ctx.admin.from('categories').select('*').eq('user_id', ctx.userId).is('deleted_at', null),
  ]);
  if (catsRes.error) throw catsRes.error;

  const categories = (catsRes.data ?? []) as Category[];
  const expenseCatIds = new Set(categories.filter((c) => c.kind === 'expense').map((c) => c.id));
  const isExpense = (id: string | null) => Boolean(id && expenseCatIds.has(id));
  const lineMap = linesByTxn(lines);

  let spent = 0;
  let income = 0;
  let count = 0;
  for (const t of txns) {
    if (t.deleted_at) continue;
    const d = localDateOf(t.occurred_at, tz);
    if (d < prev.start || d > prev.end) continue;
    const sp = spendParts(t, lineMap.get(t.id), isExpense);
    const inc = incomeOf(t, isExpense);
    if (sp.length || inc > 0) count++;
    for (const p of sp) spent += p.amount;
    income += inc;
  }
  return monthlyRecapNotice(
    { period: prev, spent: Math.max(0, spent), income, count, currency: ctx.profile.base_currency || 'INR' },
    current.start,
    ctx.now,
    noticeOptions(ctx),
  ).map(asDue);
};

/** SMS and iOS Shortcut capture confirmations. */
export const capturesKind: NotificationKind = async (ctx) => {
  const since = new Date(ctx.nowMs - 86_400_000).toISOString();
  const { data: txns, error } = await ctx.admin
    .from('transactions')
    .select('*')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null)
    .in('source', ['sms', 'shortcut'])
    .gte('created_at', since);
  if (error) throw error;
  const rows = (txns ?? []) as Transaction[];
  if (!rows.length) return [];

  const { data: cats, error: catErr } = await ctx.admin
    .from('categories')
    .select('id, name')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null);
  if (catErr) throw catErr;
  const names = new Map(((cats ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name]));
  return captureNotices(rows, names, ctx.now, noticeOptions(ctx)).map(asDue);
};

/** Waves C (budgets), E (bills) and I (IOUs, nudges, digests, captures) register their kinds here. */
export const NOTIFICATION_KINDS: NotificationKind[] = [
  billsKind,
  goalsKind,
  iouKind,
  budgetsKind,
  lowBalanceKind,
  cardDueKind,
  dailyNudgeKind,
  weeklyDigestKind,
  monthlyRecapKind,
  capturesKind,
];

// ─── recurring auto-post ────────────────────────────────────────────────────

export interface AutoPostResult {
  posted: number;
  /** Occurrences already on record (a repeat tick, or the owner marked it paid first). */
  duplicates: number;
  advanced: number;
  skipped: number;
}

const UNIQUE_VIOLATION = '23505';

/** The rate for a rule in another currency: the latest one the owner used for it, or null. */
async function latestRate(admin: Admin, userId: string, currency: string): Promise<number | null> {
  const { data, error } = await admin
    .from('transactions')
    .select('fx_rate')
    .eq('user_id', userId)
    .eq('currency', currency)
    .is('deleted_at', null)
    .order('occurred_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  const rate = Number((data ?? [])[0]?.fx_rate);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** Record every auto-post occurrence that is due, for every user. Safe to run any number of times. */
export async function autoPost(admin: Admin, nowMs: number): Promise<AutoPostResult> {
  const result: AutoPostResult = { posted: 0, duplicates: 0, advanced: 0, skipped: 0 };
  // UTC tomorrow covers every timezone ahead of UTC; each rule is then judged on its owner's clock.
  const horizon = addDays(fromUtc(nowMs), 1);
  const { data: rules, error } = await admin
    .from('recurrings')
    .select('*')
    .eq('auto_post', true)
    .eq('status', 'active')
    .is('deleted_at', null)
    .lte('next_due', horizon);
  if (error) throw error;
  const due = (rules ?? []) as Recurring[];
  if (!due.length) return result;

  const { data: profiles, error: profileError } = await admin
    .from('profiles')
    .select('id, timezone, base_currency, settings')
    .in('id', [...new Set(due.map((r) => r.user_id))]);
  if (profileError) throw profileError;
  const byId = new Map(((profiles ?? []) as TickProfile[]).map((p) => [p.id, p]));

  for (const rule of due) {
    const profile = byId.get(rule.user_id);
    if (!profile) continue;
    try {
      const tz = zoneOf(profile);
      const settings = profile.settings ?? {};
      const at = remindAt(settings);
      const plan = autoPostPlan(rule, zonedNow(tz, new Date(nowMs)), at);
      if (!plan.patch) continue;

      let rate: number | undefined;
      if (rule.currency !== profile.base_currency) {
        const found = await latestRate(admin, rule.user_id, rule.currency);
        // No rate to convert with: leave it for the owner to record (the reminder still goes out).
        if (found === null) {
          result.skipped++;
          continue;
        }
        rate = found;
      }

      let failed = false;
      for (const date of plan.post) {
        const row = {
          id: crypto.randomUUID(),
          user_id: rule.user_id,
          deleted_at: null,
          ...postingFor(rule, date, {
            occurredAt: zonedToUtc(date, clock(at), tz).toISOString(),
            baseCurrency: profile.base_currency,
            fxRate: rate,
            source: 'recurring',
            // A converted amount is a guess at today's rate: let the owner check it.
            needsReview: settings.review_recurring === true || rate !== undefined,
          }),
        };
        const { error: insertError } = await admin.from('transactions').insert(row);
        if (!insertError) result.posted++;
        else if (insertError.code === UNIQUE_VIOLATION) result.duplicates++;
        else {
          console.error('auto-post insert', rule.id, date, insertError);
          failed = true;
          break;
        }
      }
      if (failed) continue;

      // Compare-and-set: only move next_due on from the value this tick read.
      const { error: updateError } = await admin
        .from('recurrings')
        .update(plan.patch)
        .eq('id', rule.id)
        .eq('user_id', rule.user_id)
        .eq('next_due', rule.next_due);
      if (updateError) console.error('auto-post advance', rule.id, updateError);
      else result.advanced++;
    } catch (err) {
      // One broken rule must not stop the others.
      console.error('auto-post rule', rule.id, err);
    }
  }
  return result;
}

// ─── nightly FX sync ────────────────────────────────────────────────────────

export interface FxSyncResult {
  day: string;
  count: number;
  skipped?: boolean;
}

const FRANKFURTER_URL = 'https://api.frankfurter.app/latest?from=INR';
export const FX_FETCH_TIMEOUT_MS = 5000;
export const FX_RETRY_AFTER_MS = 60 * 60 * 1000;
let fxRetryNotBefore = 0;
/** Test hook: forget the failure back-off. */
export function resetFxBackoff(): void {
  fxRetryNotBefore = 0;
}

/**
 * Fetch reference FX rates from frankfurter.app into `fx_rates` once per UTC day.
 * Stores both directions (`quote → INR` and `INR → quote`) where `rate` is "multiply `base` by
 * `rate` to get `quote`" (matching `Transaction.fx_rate`).
 */
export async function syncFxRates(
  admin: Admin,
  nowMs: number,
  fetchFn: typeof fetch = fetch,
): Promise<FxSyncResult> {
  const today = fromUtc(nowMs);
  const { data: existing, error: checkErr } = await admin
    .from('fx_rates')
    .select('day')
    .eq('day', today)
    .eq('base', 'INR')
    .eq('quote', 'INR')
    .limit(1);
  if (checkErr) throw checkErr;
  if ((existing ?? []).length > 0) {
    return { day: today, count: 0, skipped: true };
  }

  // A failed fetch is not retried every minute: back off for FX_RETRY_AFTER_MS (in memory is enough;
  // a cold start just tries once more).
  if (nowMs < fxRetryNotBefore) return { day: today, count: 0, skipped: true };
  let res: Response;
  try {
    res = await fetchFn(FRANKFURTER_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FX_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`frankfurter ${res.status}`);
  } catch (err) {
    fxRetryNotBefore = nowMs + FX_RETRY_AFTER_MS;
    throw err;
  }
  const payload = (await res.json()) as { base?: string; date?: string; rates?: Record<string, number> };
  const providerDay = payload.date;
  if (!providerDay || !/^\d{4}-\d{2}-\d{2}$/.test(providerDay) || providerDay > today) {
    throw new Error('frankfurter returned an invalid rate date');
  }
  const rates = payload.rates ?? {};
  const rows: Array<{ day: string; base: string; quote: string; rate: number }> = [];

  for (const [currency, perInr] of Object.entries(rates)) {
    if (typeof perInr !== 'number' || !Number.isFinite(perInr) || perInr <= 0 || currency === 'INR') continue;
    const inrPerUnit = Number((1 / perInr).toFixed(10));
    const unitPerInr = Number(perInr.toFixed(10));
    if (inrPerUnit > 0) rows.push({ day: providerDay, base: currency, quote: 'INR', rate: inrPerUnit });
    if (unitPerInr > 0) rows.push({ day: providerDay, base: 'INR', quote: currency, rate: unitPerInr });
  }

  // INR → INR is an exact identity rate. Store it for the current UTC day as a sync marker so a
  // prior provider date is never mislabeled as today's market rate, and the per-minute tick only
  // fetches once that day.
  if (providerDay < today) {
    const { error: deleteErr } = await admin.from('fx_rates').delete().eq('day', today);
    if (deleteErr) throw deleteErr;
  }
  const storedRows = [...rows, { day: today, base: 'INR', quote: 'INR', rate: 1 }];
  if (storedRows.length) {
    const { error: upsertErr } = await admin.from('fx_rates').upsert(storedRows, { onConflict: 'day,base,quote' });
    if (upsertErr) throw upsertErr;
  }
  return { day: today, count: rows.length };
}

// ─── the tick ───────────────────────────────────────────────────────────────

/** How far back sent keys are read (covers a full monthly budget period); the log itself is pruned after 45 days. */
const DEDUPE_WINDOW_MS = 35 * 86_400_000;

let cronSecret: string | null = null;
let cronSecretFetchedAt = 0;
/** A wrong header must not turn into a Vault call per request: re-read the secret at most this often. */
export const CRON_SECRET_REFETCH_MS = 60_000;

export function resetCronSecretCache(): void {
  cronSecret = null;
  cronSecretFetchedAt = 0;
}

export async function authorized(req: Request, admin: Admin, nowMs: number = Date.now()): Promise<boolean> {
  const given = req.headers.get('x-mf-cron') ?? '';
  if (!given) return false;
  const stale = cronSecretFetchedAt === 0 || nowMs - cronSecretFetchedAt >= CRON_SECRET_REFETCH_MS;
  if (cronSecret === null && stale) {
    cronSecretFetchedAt = nowMs; // set first: a failing Vault read is throttled too
    cronSecret = await secret(admin, 'mf_cron_secret');
  }
  if (cronSecret && safeEqual(given, cronSecret)) return true;
  // The secret may have been rotated: re-read it, but at most once a minute.
  if (nowMs - cronSecretFetchedAt < CRON_SECRET_REFETCH_MS) return false;
  cronSecretFetchedAt = nowMs;
  cronSecret = await secret(admin, 'mf_cron_secret');
  return !!cronSecret && safeEqual(given, cronSecret);
}

/** Every notification due for one user right now, not sent yet (keys unclaimed). */
export async function dueFor(ctx: TickContext, kinds: NotificationKind[] = NOTIFICATION_KINDS): Promise<DueNotification[]> {
  const due: DueNotification[] = [];
  for (const kind of kinds) {
    try {
      due.push(...(await kind(ctx)).filter((m) => !ctx.sent.has(m.key)));
    } catch (err) {
      // One broken kind must not silence the others.
      console.error('tick kind', ctx.userId, err);
    }
  }
  return due;
}

/** Claim keys first so overlapping ticks can never double-send. Returns the ones this tick won. */
export async function claim(admin: Admin, userId: string, due: DueNotification[]): Promise<DueNotification[]> {
  if (!due.length) return [];
  const { data: claimed, error } = await admin
    .from('notification_log')
    .upsert(due.map((m) => ({ user_id: userId, key: m.key })), { onConflict: 'user_id,key', ignoreDuplicates: true })
    .select('key');
  if (error) throw error;
  const won = new Set((claimed ?? []).map((r: { key: string }) => r.key));
  return due.filter((m) => won.has(m.key));
}

async function runForUser(admin: Admin, profile: TickProfile, subs: Array<PushTarget & { id: string }>, nowMs: number) {
  const userId = profile.id;
  const since = new Date(nowMs - DEDUPE_WINDOW_MS).toISOString();
  const { data: log, error } = await admin.from('notification_log').select('key').eq('user_id', userId).gte('sent_at', since);
  if (error) throw error;

  const ctx: TickContext = {
    admin,
    userId,
    profile,
    now: zonedNow(zoneOf(profile), new Date(nowMs)),
    nowMs,
    sent: new Set((log ?? []).map((r: { key: string }) => r.key)),
  };

  const toSend = await claim(admin, userId, await dueFor(ctx));
  if (!toSend.length) return { sent: 0 };

  const keys = await vapidKeys(admin);
  let delivered = 0;
  const dead = new Set<string>();
  for (const message of toSend) {
    const results = await Promise.all(
      subs.map((s) =>
        sendPush(s, { title: message.title, body: message.body, url: message.url, tag: message.tag, badge: message.badge }, keys, APP_URL, {
          ttl: message.ttl ?? 6 * 3600,
        }).then((r) => ({ id: s.id, r })),
      ),
    );
    for (const { id, r } of results) {
      if (r.ok) delivered++;
      else if (r.gone) dead.add(id);
      else console.warn('push failed', r.status, r.detail);
    }
  }
  if (dead.size) await admin.from('push_subscriptions').delete().eq('user_id', userId).in('id', [...dead]);
  return { sent: delivered, keys: toSend.map((m) => m.key) };
}

export async function handleTick(req: Request): Promise<Response> {
  const admin = adminClient();
  try {
    if (!(await authorized(req, admin, Date.now()))) return json({ error: 'Forbidden' }, { status: 403 });
    const nowMs = Date.now();

    // Auto-post runs for every owner, with or without a subscribed device.
    let posted: AutoPostResult | { error: string };
    try {
      posted = await autoPost(admin, nowMs);
    } catch (err) {
      console.error('auto-post', err);
      posted = { error: 'failed' };
    }

    // Nightly FX sync (runs once per UTC day; no-ops on subsequent ticks).
    let fx: FxSyncResult | { error: string };
    try {
      fx = await syncFxRates(admin, nowMs);
    } catch (err) {
      console.error('fx-sync', err);
      fx = { error: 'failed' };
    }

    const results: Record<string, unknown> = {};
    if (NOTIFICATION_KINDS.length) {
      const { data: subs, error } = await admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth');
      if (error) throw error;
      const byUser = new Map<string, Array<PushTarget & { id: string }>>();
      for (const s of subs ?? []) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);
      if (byUser.size) {
        const { data: profiles, error: profileError } = await admin
          .from('profiles')
          .select('id, timezone, base_currency, month_start_day, number_format, settings')
          .in('id', [...byUser.keys()]);
        if (profileError) throw profileError;
        for (const profile of (profiles ?? []) as TickProfile[]) {
          try {
            results[profile.id] = await runForUser(admin, profile, byUser.get(profile.id) ?? [], nowMs);
          } catch (err) {
            console.error('tick user', profile.id, err);
            results[profile.id] = { error: 'failed' };
          }
        }
      }
    }
    return json({ ok: true, at: new Date(nowMs).toISOString(), posted, fx, results });
  } catch (err) {
    return serverError('tick', err, 'Tick failed.');
  }
}
