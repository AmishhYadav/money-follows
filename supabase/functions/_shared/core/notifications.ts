// Due-date notifications: bills and subscriptions, free trials ending, goals near their date and
// IOUs due back. Pure: the `tick` Edge Function gathers rows and sends; these rules only decide
// what is due right now and word it. Wave I adds budgets, low balance, card due, nudges and digests.
//
// Keys
// Every notice has a stable key `<kind>:<entity id>:<date or threshold>`, used as the
// notification_log key (unique per user), so a notice is sent at most once however often tick
// runs. Kinds here: bill, overdue, trial, goal, iou.
//
// Timing
// Everything is decided on the owner's wall clock (`ZonedNow` in their timezone), never the
// server's. A notice goes out at the first tick at or after the reminder time (default 9:00) on
// any day of its window, so a missed tick catches up later the same window instead of being lost.

import type { Currency, Goal, LocalDate, Minor, NotifyKind, Person, Recurring, Settlement } from './types.ts';
import type { ZonedNow } from './dates.ts';
import { addDays, diffDays } from './dates.ts';
import { fmtCountdown, fmtDateShort } from './format.ts';
import { isLiveRule, perLabel } from './recurrence.ts';
import type { GoalProgress } from './goals.ts';

export type NoticeKind = 'bill' | 'overdue' | 'trial' | 'goal' | 'iou';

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
/** Goals get one reminder this many days before their date. */
export const GOAL_REMIND_DAYS = 7;

export interface NoticeOptions {
  /** Minutes after midnight (owner's timezone) when reminders may go out. */
  remindAt?: number;
  /** Formats an amount for the message (the caller decides masking). */
  money: (minor: Minor, currency: Currency) => string;
  /** Profile notification switches (profile.settings.notify); missing = on. */
  enabled?: Partial<Record<NotifyKind, boolean>>;
}

const on = (o: NoticeOptions, kind: NotifyKind) => o.enabled?.[kind] !== false;
const timeOk = (now: ZonedNow, o: NoticeOptions) => now.minutes >= (o.remindAt ?? DEFAULT_REMIND_AT);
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
