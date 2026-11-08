// Splitting one expense between people, and across categories. Pure integer-paise maths:
// whatever the method, the shares add up to the total exactly (leftover paise go out one each in
// the order the people are listed, so the same input always gives the same answer).
//
// "Me" is the owner. In the app a participant is the string `ME` or a person id; in the database
// the owner is `person_id: null` (see `shareRows`).

import type { Minor, Transaction } from './types.ts';
import { allocate, splitEven } from './money.ts';

export const ME = 'me';

export type SplitMethod = 'equal' | 'exact' | 'percent' | 'shares' | 'items';
export const SPLIT_METHODS: readonly SplitMethod[] = ['equal', 'exact', 'percent', 'shares', 'items'];

/** One thing on a bill (a dish, a ticket) and who shared it. */
export interface SplitItem {
  id: string;
  name: string;
  amount: Minor;
  /** Participants who shared it equally. */
  people: string[];
}

/** What the Quick Add split slot holds. `values` depends on the method; see `splitAmount`. */
export interface SplitDraft {
  method: SplitMethod;
  /** `ME` or a person id, in display order. Leftover paise go to the first people. */
  people: string[];
  /** Who paid: `ME` or a person id. Someone else paying means no account of mine moved. */
  paidBy: string;
  group_id: string | null;
  /** exact: minor units · percent: hundredths of a percent (3333 = 33.33%) · shares: relative weights. */
  values: Record<string, number>;
  /** Only for the `items` method. Whatever the items don't cover (tax, tip) is shared in proportion. */
  items: SplitItem[];
  /** Set when this draft came from an expense being edited, so taking the split off also clears what was saved. */
  saved?: boolean;
}

export type SplitProblem =
  | 'no-people'
  | 'duplicate'
  | 'no-total'
  | 'exact-mismatch'
  | 'percent-mismatch'
  | 'no-weights'
  | 'no-items'
  | 'item-unshared'
  | 'items-over';

export interface SplitInput {
  method: SplitMethod;
  total: Minor;
  people: string[];
  values?: Record<string, number>;
  items?: SplitItem[];
}

export interface SplitResult {
  /** One share per entry of `people`, same order. Adds up to `total` unless `problem` is `exact-mismatch`. */
  shares: Minor[];
  /** `total` minus the sum of the shares: only non-zero for a mismatched exact split. */
  diff: Minor;
  problem: SplitProblem | null;
}

const PERCENT_FULL = 10_000;

const wholeMinor = (n: unknown): Minor => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);
const weight = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : 0);

/** Hundredths of a percent still unassigned (negative when over 100%). */
export function percentLeft(people: string[], values: Record<string, number>): number {
  return PERCENT_FULL - people.reduce((a, p) => a + wholeMinor(values[p]), 0);
}

export function splitAmount(input: SplitInput): SplitResult {
  const { method, total, people } = input;
  const values = input.values ?? {};
  const zeros = people.map(() => 0);
  if (people.length === 0) return { shares: [], diff: total, problem: 'no-people' };
  if (new Set(people).size !== people.length) return { shares: zeros, diff: total, problem: 'duplicate' };
  // NaN, Infinity and anything not a positive finite amount can't be split: flag it, never return silent zeros.
  if (!Number.isFinite(total) || !(total > 0)) return { shares: zeros, diff: 0, problem: 'no-total' };

  switch (method) {
    case 'equal':
      return { shares: splitEven(total, people.length), diff: 0, problem: null };

    case 'exact': {
      const shares = people.map((p) => wholeMinor(values[p]));
      const diff = total - shares.reduce((a, b) => a + b, 0);
      return { shares, diff, problem: diff === 0 ? null : 'exact-mismatch' };
    }

    case 'percent': {
      const weights = people.map((p) => wholeMinor(values[p]));
      const sum = weights.reduce((a, b) => a + b, 0);
      if (sum === 0) return { shares: zeros, diff: total, problem: 'no-weights' };
      // Shown even when it doesn't reach 100%, so the screen can preview; the problem still blocks Save.
      return { shares: allocate(total, weights), diff: 0, problem: sum === PERCENT_FULL ? null : 'percent-mismatch' };
    }

    case 'shares': {
      const weights = people.map((p) => weight(values[p]));
      if (weights.every((w) => w === 0)) return { shares: zeros, diff: total, problem: 'no-weights' };
      return { shares: allocate(total, weights), diff: 0, problem: null };
    }

    case 'items': {
      const items = (input.items ?? []).filter((i) => i.amount > 0);
      if (items.length === 0) return { shares: zeros, diff: total, problem: 'no-items' };
      const index = new Map(people.map((p, i) => [p, i]));
      const subtotal = people.map(() => 0);
      let covered = 0;
      for (const item of items) {
        const sharers = people.filter((p) => item.people.includes(p));
        if (sharers.length === 0) return { shares: zeros, diff: total, problem: 'item-unshared' };
        const parts = splitEven(item.amount, sharers.length);
        sharers.forEach((p, k) => (subtotal[index.get(p)!] += parts[k]));
        covered += item.amount;
      }
      if (covered > total) return { shares: zeros, diff: total - covered, problem: 'items-over' };
      // Tax, tip and rounding: shared in proportion to what each person's own items came to.
      const extra = allocate(total - covered, subtotal);
      return { shares: subtotal.map((s, i) => s + extra[i]), diff: 0, problem: null };
    }
  }
}

/** The draft's shares for `total`, one entry per participant. */
export function draftShares(draft: SplitDraft, total: Minor): SplitResult & { entries: Array<{ who: string; amount: Minor }> } {
  const result = splitAmount({ method: draft.method, total, people: draft.people, values: draft.values, items: draft.items });
  return { ...result, entries: draft.people.map((who, i) => ({ who, amount: result.shares[i] ?? 0 })) };
}

/** The owner's part of the expense: what counts as spending. Zero if the owner isn't in the split. */
export function myShareOf(draft: SplitDraft, total: Minor): Minor {
  const i = draft.people.indexOf(ME);
  return i < 0 ? 0 : (draftShares(draft, total).shares[i] ?? 0);
}

/** The `shares` table rows for a draft: the owner is `person_id: null`; empty shares are left out. */
export function shareRows(draft: SplitDraft, total: Minor): Array<{ person_id: string | null; amount: Minor }> {
  return draftShares(draft, total)
    .entries.filter((e) => e.amount > 0)
    .map((e) => ({ person_id: e.who === ME ? null : e.who, amount: e.amount }));
}

/** A starting draft: everyone shares equally, the owner paid. */
export function equalDraft(people: string[], opts: { paidBy?: string; group_id?: string | null } = {}): SplitDraft {
  return { method: 'equal', people: people.includes(ME) ? people : [ME, ...people], paidBy: opts.paidBy ?? ME, group_id: opts.group_id ?? null, values: {}, items: [] };
}

// ─── remembering how a split was entered ────────────────────────────────────

/** What is kept in `transactions.meta.split` so editing reopens the split the way it was made. */
export function splitMeta(draft: SplitDraft): Record<string, unknown> {
  return { method: draft.method, people: draft.people, values: draft.values, items: draft.method === 'items' ? draft.items : [] };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The split to show when editing a saved expense. Uses the entry details kept in `meta.split` when
 * they still match the saved shares; otherwise (SMS, Claude, an import, an old edit) it works the
 * method out: an even split reopens as Equal, anything else as Exact amounts.
 */
export function draftFromSaved(
  txn: Pick<Transaction, 'amount' | 'my_share' | 'paid_by_person_id' | 'group_id' | 'meta'>,
  shares: Array<{ person_id: string | null; amount: Minor }>,
): SplitDraft | null {
  const paidBy = txn.paid_by_person_id ?? ME;
  const byWho = new Map<string, Minor>();
  for (const s of shares) byWho.set(s.person_id ?? ME, (byWho.get(s.person_id ?? ME) ?? 0) + s.amount);
  // The owner's part may only be stored as my_share.
  if (!byWho.has(ME) && txn.my_share && txn.my_share > 0) byWho.set(ME, txn.my_share);
  if (byWho.size === 0) return null;

  const people = [...(byWho.has(ME) ? [ME] : []), ...[...byWho.keys()].filter((k) => k !== ME)];
  const saved = isRecord(txn.meta?.split) ? txn.meta.split : null;
  if (saved && Array.isArray(saved.people) && SPLIT_METHODS.includes(saved.method as SplitMethod)) {
    const method = saved.method as SplitMethod;
    const ids = saved.people.filter((p): p is string => typeof p === 'string');
    const values = isRecord(saved.values) ? (Object.fromEntries(Object.entries(saved.values).filter(([, v]) => typeof v === 'number')) as Record<string, number>) : {};
    const items = Array.isArray(saved.items) ? (saved.items as SplitItem[]).filter((i) => isRecord(i) && typeof i.amount === 'number' && Array.isArray(i.people)) : [];
    const candidate: SplitDraft = { method, people: ids, paidBy, group_id: txn.group_id, values, items };
    // Only trust it if it still produces the shares on file (the shares may have been edited elsewhere).
    const again = draftShares(candidate, txn.amount);
    if (!again.problem && again.entries.every((e) => (byWho.get(e.who) ?? 0) === e.amount) && [...byWho.keys()].every((k) => ids.includes(k))) return candidate;
  }

  const amounts = people.map((p) => byWho.get(p) ?? 0);
  const even = splitEven(
    amounts.reduce((a, b) => a + b, 0),
    people.length,
  );
  const isEven = amounts.every((a, i) => a === even[i]);
  return {
    method: isEven ? 'equal' : 'exact',
    people,
    paidBy,
    group_id: txn.group_id,
    values: isEven ? {} : Object.fromEntries(people.map((p, i) => [p, amounts[i]])),
    items: [],
  };
}

// ─── lines: one purchase across several categories ──────────────────────────

export interface LineDraft {
  category_id: string | null;
  amount: Minor;
  note: string;
}

/** `total` minus the lines; zero when they add up. */
export function linesDiff(lines: LineDraft[], total: Minor): Minor {
  return total - lines.reduce((a, l) => a + l.amount, 0);
}

export type LinesProblem = 'too-few' | 'mismatch' | 'no-category' | 'zero';

export function linesProblem(lines: LineDraft[], total: Minor): LinesProblem | null {
  if (lines.length < 2) return 'too-few';
  if (lines.some((l) => !(l.amount > 0))) return 'zero';
  if (lines.some((l) => !l.category_id)) return 'no-category';
  return linesDiff(lines, total) === 0 ? null : 'mismatch';
}
