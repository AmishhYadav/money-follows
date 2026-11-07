// Due-date and status notifications: bills and subscriptions, free trials ending, goals near their
// date, IOUs due back, budgets at 80%/100%, low balance, credit-card bills due, daily logging
// nudges, weekly digests, monthly recaps and capture confirmations. Pure: the `tick` Edge Function
// gathers rows and sends; these rules only decide what is due right now and word it.
//
// Keys
// Every notice has a stable key `<kind>:<entity id>:<date or threshold>`, used as the
// notification_log key (unique per user), so a notice is sent at most once however often tick
// runs.
//
// Timing
// Everything is decided on the owner's wall clock (`ZonedNow` in their timezone), never the
// server's. A notice goes out at the first tick at or after the reminder time (default 9:00) on
// any day of its window, so a missed tick catches up later the same window instead of being lost.
// Nothing is sent during quiet hours when the owner has switched them on.

import type { Account, AccountType, Currency, Goal, LocalDate, Minor, NotifyKind, Person, Recurring, Settlement, Transaction } from './types.ts';
import type { Period, ZonedNow } from './dates.ts';
import { addDays, daysLeftIn, diffDays, minutes, normalizeTime } from './dates.ts';
import { fmtCountdown, fmtDateShort, fmtMonthKey, fmtRange, plural } from './format.ts';
import { isLiveRule, perLabel } from './recurrence.ts';
import type { GoalProgress } from './goals.ts';
import { alertLevel, type AlertLevel, type BudgetEval } from './budget.ts';
import type { CardCycle } from './creditcard.ts';

export type NoticeKind =
  | 'bill'
  | 'overdue'
  | 'trial'
  | 'goal'
  | 'iou'
  | 'budget'
  | 'low_balance'
  | 'card_due'
  | 'daily_nudge'
  | 'weekly_digest'
  | 'monthly_recap'
  | 'capture';

export interface Notice {
  key: string;
  kind: NoticeKind;
  title: string;
  body: string;
  /** In-app path the tap opens. */
  url: string;
  /** Same tag replaces an earlier notice on the device (one per entity). */
  tag: string;
}

/** `<kind>:<entity id>:<date or threshold>` */
export function noticeKey(kind: NoticeKind, entityId: string, at: string | number): string {
  return `${kind}:${entityId}:${at}`;
}

/** Default reminder time, minutes after midnight in the owner's timezone. */
export const DEFAULT_REMIND_AT = 9 * 60;
/** Default evening "log today?" nudge time, minutes after midnight in the owner's timezone. */
export const DEFAULT_DAILY_NUDGE_AT = 21 * 60;
/** Goals get one reminder this many days before their date. */
export const GOAL_REMIND_DAYS = 7;
/** Credit-card bills remind this many days before the due date. */
export const CARD_REMIND_DAYS = 3;
/** Default low-balance threshold on spending accounts (₹1,000 in paise). */
export const DEFAULT_LOW_BALANCE: Minor = 100_000;

export interface QuietHours {
  /** Minutes after midnight (0–1439) when quiet hours start, e.g. 22 * 60. */
  start: number;
  /** Minutes after midnight (0–1439) when quiet hours end, e.g. 8 * 60. */
  end: number;
}

export const DEFAULT_QUIET_HOURS: QuietHours = { start: 22 * 60, end: 8 * 60 };

/** True when `minuteOfDay` falls inside `[start, end)` (handles overnight spans like 22:00 → 08:00). */
export function inQuietHours(minuteOfDay: number, quiet: QuietHours | null | undefined): boolean {
  if (!quiet || quiet.start === quiet.end) return false;
  if (quiet.start < quiet.end) return minuteOfDay >= quiet.start && minuteOfDay < quiet.end;
  return minuteOfDay >= quiet.start || minuteOfDay < quiet.end;
}

/** Parse quiet hours from `profile.settings` (`quiet_hours`, `quiet_start`, `quiet_end`). */
export function quietHoursOf(settings: Record<string, unknown>): QuietHours | null {
  const raw = settings.quiet_hours;
  if (!raw) return null;
  let startStr = typeof settings.quiet_start === 'string' ? settings.quiet_start : '22:00';
  let endStr = typeof settings.quiet_end === 'string' ? settings.quiet_end : '08:00';
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as { enabled?: boolean; start?: string; end?: string };
    if (obj.enabled === false) return null;
    if (typeof obj.start === 'string') startStr = obj.start;
    if (typeof obj.end === 'string') endStr = obj.end;
  } else if (raw !== true) {
    return null;
  }
  const parse = (s: string, fallback: number) => {
    try {
      return minutes(normalizeTime(s));
    } catch {
      return fallback;
    }
  };
  return {
    start: parse(startStr, DEFAULT_QUIET_HOURS.start),
    end: parse(endStr, DEFAULT_QUIET_HOURS.end),
  };
}

export interface NoticeOptions {
  /** Minutes after midnight (owner's timezone) when reminders may go out. */
  remindAt?: number;
  /** Minutes after midnight (owner's timezone) when the daily logging nudge may go out. */
  dailyNudgeAt?: number;
  /** Quiet hours window when no notification may go out. */
  quietHours?: QuietHours | null;
  /** Keys already sent in this window/period (used by budget 80% → 100% progression). */
  sent?: ReadonlySet<string>;
  /** Formats an amount for the message (the caller decides masking). */
  money: (minor: Minor, currency: Currency) => string;
  /** Profile notification switches (profile.settings.notify); missing = on. */
  enabled?: Partial<Record<NotifyKind, boolean>>;
}

const on = (o: NoticeOptions, kind: NotifyKind) => o.enabled?.[kind] !== false;
const timeOk = (now: ZonedNow, o: NoticeOptions) =>
  !inQuietHours(now.minutes, o.quietHours) && now.minutes >= (o.remindAt ?? DEFAULT_REMIND_AT);
const when = (date: LocalDate, today: LocalDate) => fmtCountdown(date, today);

/**
 * Reminders for bills, subscriptions, EMIs, SIPs and transfers: `remind_days` before each due date
 * (0 = on the day), plus one note the day after a manual bill was missed. Income rules don't
 * remind. A due date that is also the end of a free trial is covered by the trial notice.
 */
export function billNotices(recurrings: Iterable<Recurring>, now: ZonedNow, o: NoticeOptions): Notice[] {
  const out: Notice[] = [];
  if (!timeOk(now, o)) return out;
  const today = now.date;
  for (const r of recurrings) {
    if (!isLiveRule(r) || r.kind === 'income') continue;
    const due = r.next_due;
    const url = `/recurring/${r.id}`;
    const tag = `recurring:${r.id}`;

    if (r.trial_ends_on && on(o, 'trials')) {
      const end = r.trial_ends_on;
      const from = addDays(end, -Math.max(1, r.remind_days));
      if (today >= from && today <= end) {
        out.push({
          key: noticeKey('trial', r.id, end),
          kind: 'trial',
          title: `${r.name} trial ends ${when(end, today)}`,
          body: `Then ${o.money(r.amount, r.currency)}${perLabel(r)}. Cancel before ${fmtDateShort(end)} to skip the charge.`,
          url,
          tag,
        });
      }
    }
    if (!on(o, 'bills')) continue;
    if (r.trial_ends_on && r.trial_ends_on === due) continue;

    const from = addDays(due, -r.remind_days);
    if (today >= from && today <= due) {
      const amount = o.money(r.amount, r.currency);
      out.push({
        key: noticeKey('bill', r.id, due),
        kind: 'bill',
        title: r.auto_post ? `${r.name} ${diffDays(today, due) === 0 ? 'is paid' : 'will be paid'} ${when(due, today)}` : `${r.name} is due ${when(due, today)}`,
        body: r.auto_post ? `${amount}, recorded for you on ${fmtDateShort(due)}.` : `${amount} on ${fmtDateShort(due)}. Mark it paid in Money Follows when it's done.`,
        url,
        tag,
      });
    } else if (!r.auto_post && diffDays(due, today) === 1) {
      out.push({
        key: noticeKey('overdue', r.id, due),
        kind: 'overdue',
        title: `${r.name} was due yesterday`,
        body: `${o.money(r.amount, r.currency)} isn't marked paid yet.`,
        url,
        tag,
      });
    }
  }
  return out;
}

/** One reminder `GOAL_REMIND_DAYS` before a dated goal's target date, while it isn't reached. */
export function goalNotices(progress: Iterable<GoalProgress>, now: ZonedNow, o: NoticeOptions): Notice[] {
  const out: Notice[] = [];
  // NotifyKind has no 'goals' switch yet (wave I); honour one if the profile has it.
  if (!timeOk(now, o) || (o.enabled as Record<string, boolean | undefined> | undefined)?.goals === false) return out;
  for (const p of progress) {
    const g: Goal = p.goal;
    if (g.deleted_at || g.archived || !g.target_date || p.reached || p.left <= 0) continue;
    const days = diffDays(now.date, g.target_date);
    if (days < 0 || days > GOAL_REMIND_DAYS) continue;
    out.push({
      key: noticeKey('goal', g.id, g.target_date),
      kind: 'goal',
      title: `${g.name}: ${o.money(p.left, g.currency)} to go`,
      body: `Your date is ${fmtDateShort(g.target_date)}, ${when(g.target_date, now.date)}.`,
      url: `/goals/${g.id}`,
      tag: `goal:${g.id}`,
    });
  }
  return out;
}

/**
 * Money lent or borrowed with a due date: a reminder on the day, while that person's balance
 * still says it's open (`balances`: person id → positive when they owe you).
 */
export function iouNotices(
  settlements: Iterable<Settlement>,
  people: ReadonlyMap<string, Pick<Person, 'id' | 'name'>>,
  balances: ReadonlyMap<string, Minor>,
  now: ZonedNow,
  o: NoticeOptions,
): Notice[] {
  const out: Notice[] = [];
  if (!timeOk(now, o) || !on(o, 'iou_due')) return out;
  for (const s of settlements) {
    if (s.deleted_at || !s.due_on || s.due_on !== now.date) continue;
    if (s.kind === 'lend' && s.from_person_id === null && s.to_person_id) {
      const person = people.get(s.to_person_id);
      const owes = balances.get(s.to_person_id) ?? 0;
      if (!person || owes <= 0) continue;
      out.push({
        key: noticeKey('iou', s.id, s.due_on),
        kind: 'iou',
        title: `${person.name} said they'd pay you back today`,
        body: `${person.name} owes you ${o.money(owes, s.currency)}.`,
        url: `/people/${person.id}`,
        tag: `person:${person.id}`,
      });
    } else if (s.kind === 'borrow' && s.to_person_id === null && s.from_person_id) {
      const person = people.get(s.from_person_id);
      const owed = -(balances.get(s.from_person_id) ?? 0);
      if (!person || owed <= 0) continue;
      out.push({
        key: noticeKey('iou', s.id, s.due_on),
        kind: 'iou',
        title: `You said you'd pay ${person.name} back today`,
        body: `You owe ${person.name} ${o.money(owed, s.currency)}.`,
        url: `/people/${person.id}`,
        tag: `person:${person.id}`,
      });
    }
  }
  return out;
}

/** Settlements that could produce an IOU notice today (so tick only loads balances when needed). */
export function iouCandidates(settlements: Iterable<Settlement>, today: LocalDate): Settlement[] {
  return [...settlements].filter(
    (s) => !s.deleted_at && s.due_on === today && ((s.kind === 'lend' && s.from_person_id === null && !!s.to_person_id) || (s.kind === 'borrow' && s.to_person_id === null && !!s.from_person_id)),
  );
}

// ─── wave I: budgets, low balance, card due, nudges, digests, captures ──────

/**
 * Budget 80% and 100% alerts, once per budget per period via `alertLevel`.
 * Jumping straight past 80% to 100% sends only the 100% notice.
 */
export function budgetNotices(
  evals: Iterable<BudgetEval>,
  categoryNames: ReadonlyMap<string, string>,
  period: Period,
  currency: Currency,
  now: ZonedNow,
  o: NoticeOptions,
): Notice[] {
  const out: Notice[] = [];
  if (!timeOk(now, o) || !on(o, 'budgets')) return out;
  const daysLeft = daysLeftIn(period, now.date);
  for (const ev of evals) {
    if (ev.budget.deleted_at || ev.available <= 0) continue;
    const key80 = noticeKey('budget', ev.budget.id, `${period.start}:80`);
    const key100 = noticeKey('budget', ev.budget.id, `${period.start}:100`);
    const previous: AlertLevel = o.sent?.has(key100) ? 100 : o.sent?.has(key80) ? 80 : 0;
    const level = alertLevel(ev.spent, ev.available, previous);
    if (level === 0) continue;

    const label = ev.categoryId === null ? 'Monthly budget' : (categoryNames.get(ev.categoryId) ?? 'Budget');
    const spentText = o.money(ev.spent, currency);
    const limitText = o.money(ev.available, currency);
    const title =
      level === 80
        ? `${label} is at 80%`
        : ev.spent > ev.available
          ? `${label} is over by ${o.money(ev.spent - ev.available, currency)}`
          : `${label} is at its limit`;
    out.push({
      key: level === 100 ? key100 : key80,
      kind: 'budget',
      title,
      body: `${label} is at ${spentText} of ${limitText}, with ${plural(daysLeft, 'day')} left.`,
      url: '/budgets',
      tag: `budget:${ev.budget.id}`,
    });
  }
  return out;
}

const SPENDING_ACCOUNT_TYPES: readonly AccountType[] = ['cash', 'bank', 'wallet', 'upi_lite'];

/**
 * Low-balance alert on spending accounts (`cash`, `bank`, `wallet`, `upi_lite`), at most once per
 * account per day while its balance is strictly below `threshold` (default ₹1,000).
 */
export function lowBalanceNotices(
  accounts: Iterable<Account>,
  balances: ReadonlyMap<string, Minor>,
  now: ZonedNow,
  o: NoticeOptions & { threshold?: Minor | Readonly<Record<string, Minor>> },
): Notice[] {
  const out: Notice[] = [];
  if (!timeOk(now, o) || !on(o, 'low_balance')) return out;
  for (const a of accounts) {
    if (a.deleted_at || a.archived || !SPENDING_ACCOUNT_TYPES.includes(a.type)) continue;
    const threshold =
      typeof o.threshold === 'number'
        ? o.threshold
        : typeof o.threshold === 'object' && o.threshold !== null
          ? (o.threshold[a.id] ?? DEFAULT_LOW_BALANCE)
          : DEFAULT_LOW_BALANCE;
    if (threshold <= 0) continue;
    const bal = balances.get(a.id) ?? a.opening_balance;
    if (bal >= threshold) continue;
    out.push({
      key: noticeKey('low_balance', a.id, now.date),
      kind: 'low_balance',
      title: `${a.name} is down to ${o.money(bal, a.currency)}`,
      body: `Below your ${o.money(threshold, a.currency)} low-balance mark.`,
      url: `/accounts/${a.id}`,
      tag: `account:${a.id}`,
    });
  }
  return out;
}

/**
 * Credit-card statement due reminders via B's `cardCycle`: within `remindDays` (default 3) before
 * the due date, plus one overdue reminder the day after if still unpaid.
 */
export function cardDueNotices(
  accounts: Iterable<Account>,
  cycles: ReadonlyMap<string, CardCycle>,
  now: ZonedNow,
  o: NoticeOptions & { remindDays?: number },
): Notice[] {
  const out: Notice[] = [];
  if (!timeOk(now, o) || !on(o, 'card_due')) return out;
  const windowDays = o.remindDays ?? CARD_REMIND_DAYS;
  for (const a of accounts) {
    if (a.deleted_at || a.archived || a.type !== 'credit_card') continue;
    const cycle = cycles.get(a.id);
    if (!cycle || cycle.dueAmount <= 0 || !cycle.dueDate || cycle.daysToDue === null) continue;
    if (cycle.daysToDue >= 0 && cycle.daysToDue <= windowDays) {
      out.push({
        key: noticeKey('card_due', a.id, cycle.dueDate),
        kind: 'card_due',
        title: `${a.name} bill is due ${when(cycle.dueDate, now.date)}`,
        body: `${o.money(cycle.dueAmount, a.currency)} from the ${fmtDateShort(cycle.statementDate)} statement, due ${fmtDateShort(cycle.dueDate)}.`,
        url: `/accounts/${a.id}`,
        tag: `card:${a.id}`,
      });
    } else if (cycle.daysToDue === -1) {
      out.push({
        key: noticeKey('card_due', a.id, `${cycle.dueDate}:overdue`),
        kind: 'card_due',
        title: `${a.name} bill was due yesterday`,
        body: `${o.money(cycle.dueAmount, a.currency)} is still unpaid from the ${fmtDateShort(cycle.statementDate)} statement.`,
        url: `/accounts/${a.id}`,
        tag: `card:${a.id}`,
      });
    }
  }
  return out;
}

/**
 * Daily "log today?" nudge at `dailyNudgeAt` (default 21:00), ONLY when nothing has been logged
 * on `now.date` yet.
 */
export function dailyNudgeNotice(hasLoggedToday: boolean, now: ZonedNow, o: NoticeOptions): Notice[] {
  if (hasLoggedToday || !on(o, 'daily_nudge')) return [];
  if (inQuietHours(now.minutes, o.quietHours)) return [];
  const target = o.dailyNudgeAt ?? DEFAULT_DAILY_NUDGE_AT;
  if (now.minutes < target) return [];
  return [
    {
      key: noticeKey('daily_nudge', 'self', now.date),
      kind: 'daily_nudge',
      title: 'Anything to log today?',
      body: `Nothing is on the books for ${fmtDateShort(now.date)} yet.`,
      url: '/?quickadd=1',
      tag: 'daily-nudge',
    },
  ];
}

export interface WeeklyDigestInput {
  weekStart: LocalDate;
  weekEnd: LocalDate;
  spent: Minor;
  count: number;
  topCategory?: { name: string; amount: Minor } | null;
  currency: Currency;
}

/** Weekly digest on Sunday (`weekday === 7`) at or after the reminder time. */
export function weeklyDigestNotice(summary: WeeklyDigestInput, now: ZonedNow, o: NoticeOptions): Notice[] {
  if (now.weekday !== 7 || !timeOk(now, o) || !on(o, 'weekly_digest') || summary.count <= 0) return [];
  const top = summary.topCategory
    ? ` · most in ${summary.topCategory.name} (${o.money(summary.topCategory.amount, summary.currency)})`
    : '';
  return [
    {
      key: noticeKey('weekly_digest', 'self', now.date),
      kind: 'weekly_digest',
      title: `${o.money(summary.spent, summary.currency)} spent this week`,
      body: `${plural(summary.count, 'entry', 'entries')} across ${fmtRange(summary.weekStart, summary.weekEnd)}${top}.`,
      url: '/insights',
      tag: 'weekly-digest',
    },
  ];
}

export interface MonthlyRecapInput {
  /** The period that just closed. */
  period: Period;
  spent: Minor;
  income: Minor;
  count: number;
  currency: Currency;
}

/** Monthly recap on the first day of the new budget period (`now.date === currentPeriodStart`). */
export function monthlyRecapNotice(
  recap: MonthlyRecapInput,
  currentPeriodStart: LocalDate,
  now: ZonedNow,
  o: NoticeOptions,
): Notice[] {
  if (now.date !== currentPeriodStart || !timeOk(now, o) || !on(o, 'monthly_recap') || recap.count <= 0) return [];
  const incomePart = recap.income > 0 ? `${o.money(recap.income, recap.currency)} came in · ` : '';
  return [
    {
      key: noticeKey('monthly_recap', 'self', recap.period.month),
      kind: 'monthly_recap',
      title: `${fmtMonthKey(recap.period.month)} recap: ${o.money(recap.spent, recap.currency)} spent`,
      body: `${incomePart}${plural(recap.count, 'entry', 'entries')} from ${fmtRange(recap.period.start, recap.period.end)}.`,
      url: '/insights',
      tag: 'monthly-recap',
    },
  ];
}

/** Confirmation notice for an SMS or iOS Shortcut capture so the owner can review or recategorise it. */
export function captureNotice(
  txn: Pick<Transaction, 'id' | 'kind' | 'amount' | 'currency' | 'payee' | 'source' | 'deleted_at'>,
  categoryName: string | null | undefined,
  now: ZonedNow,
  o: NoticeOptions,
): Notice | null {
  if (txn.deleted_at || (txn.source !== 'sms' && txn.source !== 'shortcut')) return null;
  if (!on(o, 'captures') || inQuietHours(now.minutes, o.quietHours)) return null;
  const where = txn.payee ? ` at ${txn.payee}` : '';
  const cat = categoryName ? `${categoryName} · ` : '';
  return {
    key: noticeKey('capture', txn.id, 'created'),
    kind: 'capture',
    title: `Logged ${o.money(txn.amount, txn.currency)}${where}`,
    body: `${cat}Tap to check or change it.`,
    url: `/activity?txn=${txn.id}`,
    tag: `capture:${txn.id}`,
  };
}

/** Batch helper for captured transactions waiting for a confirmation push. */
export function captureNotices(
  txns: Iterable<Pick<Transaction, 'id' | 'kind' | 'amount' | 'currency' | 'payee' | 'source' | 'deleted_at' | 'category_id'>>,
  categoryNames: ReadonlyMap<string, string>,
  now: ZonedNow,
  o: NoticeOptions,
): Notice[] {
  const out: Notice[] = [];
  for (const t of txns) {
    const n = captureNotice(t, t.category_id ? categoryNames.get(t.category_id) : null, now, o);
    if (n) out.push(n);
  }
  return out;
}
