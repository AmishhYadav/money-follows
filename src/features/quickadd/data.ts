// Writes for Quick Add: the transaction, the rows slots add with it (in ONE putAll), payee memory,
// the remembered account and mode, and Undo.

import { clock, localDateOf, zonedNow, zonedToUtc } from '@core/dates.ts';
import { txnDate } from '@core/ledger.ts';
import { convert, lookupFallbackRate } from '@core/money.ts';
import { getCachedFxRows, lookupFxRate } from '@/features/settings/fx';
import { applyRules } from '@core/rules.ts';
import { payeeKey } from '@core/text.ts';
import type { Transaction, TxnKind } from '@core/types.ts';
import { patch, patchProfile, put, putAll, remove, rowBase, useDB, type TableName } from '@/data/store';
import { quickAddSlots, SLOT_KEYS, type Entries, type SlotKey, type SlotValues } from './slots';
import type { QuickAddPrefill } from './store';

export interface Draft {
  kind: TxnKind;
  /** Minor units of `currency`, always positive. */
  amount: number;
  currency: string;
  /** Multiply `amount` by this for the base currency. Ignored for the base currency. */
  fx_rate?: number;
  category_id: string | null;
  account_id: string | null;
  to_account_id: string | null;
  to_amount?: number | null;
  mode_id: string | null;
  payee: string;
  note: string;
  /** Local date the money moved. */
  date: string;
  exclude_from_budget: boolean;
  tags?: string[];
  status?: 'cleared' | 'pending';
  goal_id?: string | null;
  group_id?: string | null;
  /** What the slots hold (split, lines, repeat, goal), by slot key. */
  slots?: SlotValues;
}

// ─── starting a draft ───────────────────────────────────────────────────────

export interface DraftEnv {
  today: string;
  timeZone: string;
  baseCurrency: string;
  travelCurrency?: string | null;
  /** `rows.transactions`, to find the transaction being edited or duplicated. */
  txns: Record<string, Transaction>;
  /** The remembered account and mode, already resolved against the live accounts. */
  defaults: { accountId: string | null; toAccountId: string | null; modeId: string | null };
}

/**
 * The form's starting values. Priority: what the prefill says, then the transaction being edited or
 * duplicated, then the remembered defaults. A duplicate is dated today and has no notes about review.
 */
export function draftFromPrefill(prefill: QuickAddPrefill | null, env: DraftEnv): Draft {
  const p = prefill ?? {};
  const src = p.editId ? env.txns[p.editId] : p.duplicateOf ? env.txns[p.duplicateOf] : undefined;
  const editing = !!(p.editId && src);
  const pick = <T,>(fromPrefill: T | undefined, fromSrc: T | undefined, fallback: T): T =>
    fromPrefill !== undefined ? fromPrefill : fromSrc !== undefined ? fromSrc : fallback;
  const srcKind = src && src.kind !== 'adjustment' ? src.kind : undefined;
  const kind: TxnKind = pick<TxnKind>(p.kind, srcKind, 'expense');
  let date = env.today;
  if (p.occurred_at) date = localDateOf(p.occurred_at, env.timeZone);
  else if (editing && src) date = txnDate(src, env.timeZone);
  const d = env.defaults;
  return {
    kind,
    amount: pick(p.amount, src?.amount, 0),
    currency: pick(p.currency, src?.currency, env.travelCurrency ?? env.baseCurrency),
    fx_rate: editing && src && src.currency !== env.baseCurrency ? src.fx_rate : undefined,
    category_id: kind === 'transfer' ? null : pick(p.category_id, src?.category_id, null),
    account_id: pick(p.account_id, src ? src.account_id : undefined, d.accountId),
    to_account_id: kind === 'transfer' ? pick(p.to_account_id, src?.to_account_id, d.toAccountId) : null,
    to_amount: kind === 'transfer' ? pick(p.to_amount, src?.to_amount, null) : null,
    mode_id: kind === 'transfer' ? null : pick(p.mode_id, src ? src.mode_id : undefined, d.modeId),
    payee: pick(p.payee ?? undefined, src?.payee ?? undefined, ''),
    note: pick(p.note ?? undefined, src?.note ?? undefined, ''),
    date,
    exclude_from_budget: pick(p.exclude_from_budget, src?.exclude_from_budget, false),
    tags: pick(p.tags, src?.tags, []),
    status: pick(p.status, src?.status, 'cleared'),
    goal_id: pick(p.goal_id, src ? src.goal_id : undefined, null),
    group_id: pick(p.group_id, src ? src.group_id : undefined, null),
  };
}

// ─── saving ─────────────────────────────────────────────────────────────────

/** Today keeps the exact moment; another day keeps the current clock time on that day. */
function occurredAt(date: string, today: string, timeZone: string, now: Date): string {
  if (date === today) return now.toISOString();
  const time = clock(zonedNow(timeZone, now).minutes);
  return zonedToUtc(date, time, timeZone).toISOString();
}

/** Payee memory: the next time this payee is typed, its category and mode come with it. */
function rememberPayee(d: Draft, now: Date): string | null {
  const name = d.payee.trim();
  if (!name || d.kind === 'transfer') return null;
  const key = payeeKey(name);
  if (!key) return null;
  const stamp = now.toISOString();
  const existing = Object.values(useDB.getState().rows.payees).find((p) => !p.deleted_at && p.match_key === key);
  if (existing) {
    patch('payees', existing.id, { category_id: d.category_id, mode_id: d.mode_id, account_id: d.account_id, use_count: existing.use_count + 1, last_used_at: stamp });
    return existing.id;
  }
  const row = { ...rowBase(), name, match_key: key, aliases: [], category_id: d.category_id, mode_id: d.mode_id, account_id: d.account_id, use_count: 1, last_used_at: stamp };
  put('payees', row);
  return row.id;
}

/** The first message from a filled slot that blocks Save, or null. */
export function slotProblem(d: Draft): string | null {
  for (const key of SLOT_KEYS) {
    const slot = quickAddSlots[key];
    const value = d.slots?.[key];
    if (!slot?.validate || value === null || value === undefined) continue;
    const message = slot.validate(value, d);
    if (message) return message;
  }
  return null;
}

export interface SavedDraft {
  txn: Transaction;
  /** The transaction as it was before an edit; null for a new one. */
  before: Transaction | null;
  /** Every row written with it (the transaction first). */
  entries: Entries;
  /** Rows that did not exist before this save (what Undo takes away). */
  created: Array<[TableName, string]>;
  /** Every other row in `entries` as it was before the save (what Undo puts back). */
  previous: Entries;
}

export function saveDraft(d: Draft, opts: { today: string; timeZone: string; editId?: string; now?: Date }): SavedDraft {
  const state = useDB.getState();
  const now = opts.now ?? new Date();
  const base = state.profile?.base_currency ?? 'INR';
  if (
    d.currency.toUpperCase() !== base.toUpperCase() &&
    (!Number.isFinite(d.fx_rate) || (d.fx_rate ?? 0) <= 0)
  ) {
    throw new Error('An exchange rate is required before saving a foreign-currency transaction.');
  }
  const before = opts.editId ? (state.rows.transactions[opts.editId] ?? null) : null;
  // Rules shape a new entry. An edit is the owner correcting it by hand, so rules stay out of it.
  const ruleResult =
    before || d.kind === 'transfer' || d.kind === 'adjustment'
      ? null
      : applyRules(Object.values(state.rows.rules), {
          kind: d.kind,
          amount: d.amount,
          account_id: d.account_id,
          category_id: d.category_id,
          mode_id: d.mode_id,
          payee: d.payee,
          note: d.note,
          tags: d.tags,
          source: 'manual',
          needs_review: false,
          exclude_from_budget: d.exclude_from_budget,
        });
  const draft: Draft = ruleResult
    ? {
        ...d,
        category_id: ruleResult.target.category_id ?? null,
        account_id: ruleResult.target.account_id ?? null,
        mode_id: ruleResult.target.mode_id ?? null,
        payee: ruleResult.target.payee ?? d.payee,
        tags: ruleResult.target.tags ?? d.tags,
        exclude_from_budget: ruleResult.target.exclude_from_budget ?? d.exclude_from_budget,
      }
    : d;
  const payee_id = rememberPayee(draft, now);
  const rate = draft.currency.toUpperCase() === base.toUpperCase() ? 1 : draft.fx_rate!;
  const fromAcc = draft.account_id ? state.rows.accounts[draft.account_id] : undefined;
  const toAcc = draft.to_account_id ? state.rows.accounts[draft.to_account_id] : undefined;
  // Between currencies a transfer stores what arrived. Quick Add passes it (typed, or its shown
  // estimate); callers that don't get the same estimate: the latest known rate, else the reference one.
  let to_amount: number | null = null;
  if (draft.kind === 'transfer' && fromAcc && toAcc && fromAcc.currency !== toAcc.currency) {
    if (draft.to_amount && draft.to_amount > 0) to_amount = draft.to_amount;
    else {
      const crossRate = lookupFxRate(getCachedFxRows(), fromAcc.currency, toAcc.currency, draft.date)?.rate ?? lookupFallbackRate(fromAcc.currency, toAcc.currency);
      if (!crossRate) throw new Error(`Enter the amount that arrives in ${toAcc.currency}.`);
      to_amount = convert(draft.amount, crossRate, fromAcc.currency, toAcc.currency);
    }
  }
  const fields = {
    kind: draft.kind,
    amount: draft.amount,
    currency: draft.currency,
    fx_rate: rate,
    amount_base: draft.currency.toUpperCase() === base.toUpperCase() ? draft.amount : convert(draft.amount, rate, draft.currency, base),
    account_id: draft.account_id,
    to_account_id: draft.kind === 'transfer' ? draft.to_account_id : null,
    to_amount,
    category_id: draft.kind === 'transfer' ? null : draft.category_id,
    payee_id,
    payee: draft.payee.trim() || null,
    mode_id: draft.kind === 'transfer' ? null : draft.mode_id,
    note: draft.note.trim() || null,
    tags: (draft.tags ?? []).map((t) => t.trim()).filter(Boolean),
    status: draft.status ?? 'cleared',
    exclude_from_budget: draft.exclude_from_budget,
    goal_id: draft.goal_id ?? null,
    group_id: draft.group_id ?? null,
  };

  let txn: Transaction;
  if (before) {
    // Editing keeps the moment unless the date changed, and counts as reviewing an inbox row.
    const occurred_at = txnDate(before, opts.timeZone) === draft.date ? before.occurred_at : occurredAt(draft.date, opts.today, opts.timeZone, now);
    txn = { ...before, ...fields, occurred_at, needs_review: false };
  } else {
    txn = {
      ...rowBase(),
      ...fields,
      occurred_at: occurredAt(draft.date, opts.today, opts.timeZone, now),
      needs_review: false,
      source: 'manual',
      recurring_id: null,
      paid_by_person_id: null,
      my_share: null,
      dedupe_key: null,
      meta: {},
    };
  }

  // Slots shape the transaction and add rows; everything is written together.
  const extra: Entries = [];
  const slotKeys: SlotKey[] = [];
  for (const key of SLOT_KEYS) {
    const slot = quickAddSlots[key];
    const value = draft.slots?.[key];
    if (!slot || value === null || value === undefined) continue;
    slotKeys.push(key);
    if (slot.patchTxn) txn = { ...txn, ...slot.patchTxn(value, txn) };
  }
  for (const key of slotKeys) {
    const slot = quickAddSlots[key]!;
    if (slot.rows) extra.push(...slot.rows(draft.slots![key], txn));
  }
  const entries: Entries = [['transactions', txn], ...extra];
  const existing = state.rows;
  const previous = extra.filter(([table, row]) => (existing[table] as Record<string, unknown>)[row.id]).map(
    ([table, row]) => [table, (existing[table] as Record<string, unknown>)[row.id]] as Entries[number],
  );
  putAll(entries);

  // Remember the account and mode for next time (expenses only: transfers and income differ).
  const settings = state.profile?.settings ?? {};
  if (draft.kind === 'expense' && (settings.default_account_id !== draft.account_id || settings.default_mode_id !== draft.mode_id)) {
    patchProfile({ settings: { ...settings, default_account_id: draft.account_id, default_mode_id: draft.mode_id } });
  }

  const rows = state.rows;
  const created = entries
    .filter(([table, row]) => !(rows[table] as Record<string, unknown>)[row.id])
    .map(([table, row]): [TableName, string] => [table, row.id]);
  return { txn, before, entries, created, previous };
}

/** Undo for a save: remove a new transaction and what came with it, or put an edited one back. */
export function undoSaved(saved: SavedDraft): void {
  if (saved.before) put('transactions', saved.before);
  else remove('transactions', saved.txn.id);
  // Rows the save changed in place (an edited split's shares, a linked rule) go back as they were,
  // including the ones it soft-deleted.
  if (saved.previous.length) putAll(saved.previous);
  for (const [table, id] of saved.created) {
    if (table === 'transactions') continue;
    // Children that cascade with the transaction are already gone; only the rest need removing.
    const row = (useDB.getState().rows[table] as Record<string, { deleted_at: string | null } | undefined>)[id];
    if (row && !row.deleted_at) remove(table, id);
  }
}
