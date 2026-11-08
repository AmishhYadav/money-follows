// Recurring rules in the app: the hooks every bills screen reads (live rules, what's paid, what's
// coming, what Home reserves) and the writes (save, mark paid, skip, pause, cancel, delete,
// suggestions). All maths is core/recurrence.ts; this file gathers store rows and writes.

import { useMemo } from 'react';
import { addDays, localDateOf, type Period } from '@core/dates.ts';
import { lookupFallbackRate } from '@core/money.ts';
import {
  afterOccurrence,
  detectRecurring,
  firstDueFrom,
  isLiveRule,
  obligationsIn,
  paidOccurrences,
  postingFor,
  recurringDedupeKey,
  subscriptionTotals,
  upcoming,
  withNewAmount,
  type DetectInput,
  type Detected,
  type UpcomingItem,
} from '@core/recurrence.ts';
import type { LocalDate, Recurring, RecurringKind } from '@core/types.ts';
import { useBaseCurrency, useLedger, useProfile, useTable, useToday } from '@/data/hooks';
import { patch, patchProfile, put, putAll, remove, restore, rowBase, useDB } from '@/data/store';
import { getCachedFxRows, lookupFxRate } from '@/features/settings/fx';

/** Kinds that take money out (Home's "next 7 days" and reminders); income is listed separately. */
export const OUT_KINDS: readonly RecurringKind[] = ['bill', 'subscription', 'emi', 'sip', 'transfer'];

// ─── reading ────────────────────────────────────────────────────────────────

/** Every recurring row that isn't deleted, soonest first (paused and ended ones included). */
export function useRules(): Recurring[] {
  const rows = useTable('recurrings');
  return useMemo(
    () => Object.values(rows).filter((r) => !r.deleted_at).sort((a, b) => a.next_due.localeCompare(b.next_due) || a.name.localeCompare(b.name)),
    [rows],
  );
}

/** Occurrences already recorded (transactions linked to a rule), as recurringDedupeKeys. */
export function usePaid(): ReadonlySet<string> {
  const rows = useTable('recurrings');
  const { txns, dateOf } = useLedger();
  return useMemo(() => {
    const map = new Map(Object.values(rows).map((r) => [r.id, r]));
    return paidOccurrences(txns, (id) => dateOf.get(id), map);
  }, [rows, txns, dateOf]);
}

/**
 * Bills, subscriptions and EMIs still to pay in `period` that will count as spending (base currency
 * rules). What Home and the budget screens reserve out of the month (`useReserved`).
 */
export function useObligations(period: Period): number {
  const rules = useRules();
  const paid = usePaid();
  const today = useToday();
  const base = useBaseCurrency();
  return useMemo(() => obligationsIn(rules, period, today, { paid, currency: base }), [rules, period, today, paid, base]);
}

/** What falls due from today to `days` ahead (overdue first), optionally only some kinds. */
export function useUpcoming(days: number, kinds?: readonly RecurringKind[]): UpcomingItem[] {
  const rules = useRules();
  const paid = usePaid();
  const today = useToday();
  return useMemo(() => upcoming(rules, today, addDays(today, days), today, { paid, kinds }), [rules, paid, today, days, kinds]);
}

/** Everything due in [from, to] (the calendar month). */
export function useDueBetween(from: LocalDate, to: LocalDate): UpcomingItem[] {
  const rules = useRules();
  const paid = usePaid();
  const today = useToday();
  return useMemo(() => upcoming(rules, from, to, today, { paid, maxOverdue: 0 }), [rules, paid, today, from, to]);
}

export function useSubscriptionTotals() {
  const rules = useRules();
  const base = useBaseCurrency();
  return useMemo(() => subscriptionTotals(rules, base), [rules, base]);
}

/** Payments of one rule, newest first. */
export function useRulePayments(ruleId: string) {
  const { txns } = useLedger();
  return useMemo(() => txns.filter((t) => t.recurring_id === ruleId), [txns, ruleId]);
}

function dismissedOf(settings: Record<string, unknown> | undefined): string[] {
  const v = settings?.dismissed_recurring;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** "Looks like a subscription" suggestions from the last 13 months of spending and income. */
export function useDetected(): Detected[] {
  const { txns, dateOf } = useLedger();
  const rows = useTable('recurrings');
  const profile = useProfile();
  const today = useToday();
  const base = useBaseCurrency();
  const settings = profile?.settings;
  return useMemo(() => {
    const since = addDays(today, -400);
    const input: DetectInput[] = [];
    for (const t of txns) {
      const date = dateOf.get(t.id)!;
      if (date < since) break; // newest first
      if (t.kind !== 'expense' && t.kind !== 'income') continue;
      if (t.currency !== base || t.needs_review) continue;
      input.push({
        id: t.id,
        date,
        amount: t.amount_base,
        payee: t.payee,
        payee_id: t.payee_id,
        kind: t.kind,
        category_id: t.category_id,
        account_id: t.account_id,
        mode_id: t.mode_id,
        recurring_id: t.recurring_id,
      });
    }
    return detectRecurring(input, { today, existing: Object.values(rows), dismissed: new Set(dismissedOf(settings)) });
  }, [txns, dateOf, rows, settings, today, base]);
}

// ─── writing ────────────────────────────────────────────────────────────────

export type RuleFields = Omit<Recurring, 'id' | 'user_id' | 'deleted_at' | 'created_at' | 'updated_at'>;

/** A new rule's columns, every one filled. */
export function blankRule(today: LocalDate, o: Partial<RuleFields> = {}): RuleFields {
  return {
    kind: 'bill',
    name: '',
    amount: 0,
    currency: 'INR',
    account_id: null,
    to_account_id: null,
    category_id: null,
    payee_id: null,
    mode_id: null,
    freq: 'monthly',
    interval: 1,
    anchor_date: today,
    day_rule: 'same',
    next_due: today,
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

/**
 * Create or update a rule. A changed schedule re-anchors on the new first due date; a changed
 * amount keeps the old price in the history (price-change alerts). Returns the saved row and Undo.
 */
export function saveRule(fields: RuleFields, opts: { id?: string; today: LocalDate }): { rule: Recurring; undo: () => void } {
  const rows = useDB.getState().rows.recurrings;
  const before = opts.id ? rows[opts.id] : undefined;
  let next: Recurring;
  if (before) {
    const priced = withNewAmount(before, fields.amount, opts.today);
    next = { ...before, ...fields, ...priced };
  } else {
    next = { ...rowBase(), ...fields };
  }
  // A new rule, or a changed schedule, counts from its next due date. An unchanged one keeps its
  // anchor, so a rule on the 31st that is due on 30 Apr still returns to the 31st.
  const rescheduled = !before || before.next_due !== next.next_due || before.freq !== next.freq || before.interval !== next.interval || before.day_rule !== next.day_rule;
  if (rescheduled) next.anchor_date = next.next_due;
  put('recurrings', next);
  return {
    rule: next,
    undo: () => {
      if (before) put('recurrings', before);
      else remove('recurrings', next.id);
    },
  };
}

/** True when this occurrence already has a live transaction (from tick, another device, or a double tap). */
function alreadyRecorded(ruleId: string, due: LocalDate): boolean {
  const key = recurringDedupeKey(ruleId, due);
  return Object.values(useDB.getState().rows.transactions).some((t) => !t.deleted_at && t.dedupe_key === key);
}

/** Thrown by `markPaid` when a foreign-currency rule has no exchange rate to book it at. The message is fit for a toast. */
export class MissingFxRateError extends Error {
  constructor(readonly from: string, readonly to: string) {
    super(`No exchange rate from ${from} to ${to} yet, so this can't be recorded. Open Settings, then Currency, to refresh rates.`);
    this.name = 'MissingFxRateError';
  }
}

/**
 * Mark the occurrence on `due` paid: one transaction dated now (or `paidOn`), carrying the same
 * dedupe key tick uses, and the rule moves to its next due date, in one write. Never records an
 * occurrence twice. Returns Undo. A foreign-currency rule is booked at the cached rate for the day
 * it is paid (else the offline reference rate), exactly as Quick Add does; with no rate at all it
 * throws `MissingFxRateError` and writes nothing, rather than booking the foreign amount 1:1.
 */
export function markPaid(rule: Recurring, due: LocalDate, opts: { now?: Date; occurredAt?: string } = {}): { created: boolean; undo: () => void } {
  const state = useDB.getState();
  const base = state.profile?.base_currency ?? 'INR';
  const before = state.rows.recurrings[rule.id] ?? rule;
  const advanced: Recurring = { ...before, ...afterOccurrence(before, due) };
  if (alreadyRecorded(rule.id, due)) {
    put('recurrings', advanced);
    return { created: false, undo: () => put('recurrings', before) };
  }
  const occurredAt = opts.occurredAt ?? (opts.now ?? new Date()).toISOString();
  let fxRate: number | undefined;
  if (before.currency.toUpperCase() !== base.toUpperCase()) {
    const paidOn = localDateOf(occurredAt, state.profile?.timezone ?? 'UTC');
    const rate = lookupFxRate(getCachedFxRows(), before.currency, base, paidOn)?.rate ?? lookupFallbackRate(before.currency, base);
    if (!rate || !Number.isFinite(rate) || rate <= 0) throw new MissingFxRateError(before.currency, base);
    fxRate = rate;
  }
  const txn = {
    ...rowBase(),
    ...postingFor(before, due, { occurredAt, baseCurrency: base, fxRate, source: 'manual' }),
    // A foreign-currency bill paid by hand: its rate is a guess, so it waits in the inbox.
    needs_review: before.currency !== base,
  };
  putAll([
    ['transactions', txn],
    ['recurrings', advanced],
  ]);
  return {
    created: true,
    undo: () => {
      remove('transactions', txn.id);
      put('recurrings', before);
    },
  };
}

/** Skip the occurrence on `due` (nothing is recorded). Returns Undo. */
export function skipOccurrence(rule: Recurring, due: LocalDate): () => void {
  const before = useDB.getState().rows.recurrings[rule.id] ?? rule;
  put('recurrings', { ...before, ...afterOccurrence(before, due) });
  return () => put('recurrings', before);
}

/** Pause, resume or cancel. Resuming starts again from today rather than piling up missed dates. */
export function setStatus(rule: Recurring, status: Recurring['status'], today: LocalDate): () => void {
  const before = useDB.getState().rows.recurrings[rule.id] ?? rule;
  const changes: Partial<Recurring> = { status };
  if (status === 'active' && before.next_due < today) {
    const next = firstDueFrom(before, today);
    if (next) changes.next_due = next;
  }
  patch('recurrings', rule.id, changes);
  return () => put('recurrings', before);
}

/** Soft delete; past payments keep their link. Returns Undo. */
export function deleteRule(id: string): () => void {
  remove('recurrings', id);
  return () => restore('recurrings', id);
}

/** Turn a suggestion into a rule, due next on the date the pattern says. */
export function ruleFromDetected(d: Detected, currency: string): RuleFields {
  return blankRule(d.next, {
    kind: d.kind,
    name: d.name.slice(0, 60),
    amount: d.amount,
    currency,
    account_id: d.account_id,
    category_id: d.category_id,
    payee_id: d.payee_id,
    mode_id: d.mode_id,
    freq: d.freq,
    interval: d.interval,
    anchor_date: d.next,
    next_due: d.next,
    remind_days: d.kind === 'subscription' ? 1 : 2,
  });
}

/** Link the suggestion's past payments to the new rule, so its history shows up at once. */
export function adoptDetected(d: Detected, currency: string, today: LocalDate): { rule: Recurring; undo: () => void } {
  const saved = saveRule(ruleFromDetected(d, currency), { today });
  const rows = useDB.getState().rows.transactions;
  const linked = d.txnIds.map((id) => rows[id]).filter((t) => t && !t.deleted_at && !t.recurring_id);
  if (linked.length) putAll(linked.map((t) => ['transactions', { ...t, recurring_id: saved.rule.id }] as ['transactions', typeof t]));
  return {
    rule: saved.rule,
    undo: () => {
      const now = useDB.getState().rows.transactions;
      const back = linked.map((t) => now[t.id]).filter(Boolean).map((t) => ['transactions', { ...t, recurring_id: null }] as ['transactions', typeof t]);
      if (back.length) putAll(back);
      saved.undo();
    },
  };
}

/** Hide a suggestion for good (kept on the profile so every device agrees). Returns Undo. */
export function dismissDetected(key: string): () => void {
  const profile = useDB.getState().profile;
  if (!profile) return () => {};
  const list = dismissedOf(profile.settings);
  if (!list.includes(key)) patchProfile({ settings: { ...profile.settings, dismissed_recurring: [...list, key].slice(-200) } });
  return () => {
    const p = useDB.getState().profile;
    if (p) patchProfile({ settings: { ...p.settings, dismissed_recurring: dismissedOf(p.settings).filter((k) => k !== key) } });
  };
}

export { isLiveRule };
