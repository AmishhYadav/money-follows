// Writes for Quick Add: the transaction itself, payee memory, and the remembered account/mode.
// Wave 1 (agent A) extends this with splits, tags, receipts, templates and rules.

import { zonedToUtc } from '@core/dates.ts';
import { txnDate } from '@core/ledger.ts';
import { payeeKey } from '@core/text.ts';
import type { Transaction, TxnKind } from '@core/types.ts';
import { patch, patchProfile, put, rowBase, useDB } from '@/data/store';

export interface Draft {
  kind: TxnKind;
  amount: number;
  currency: string;
  category_id: string | null;
  account_id: string | null;
  to_account_id: string | null;
  mode_id: string | null;
  payee: string;
  note: string;
  /** Local date the money moved. */
  date: string;
  exclude_from_budget: boolean;
}

/** Today keeps the exact moment; another day keeps the current clock time on that day. */
function occurredAt(date: string, today: string, timeZone: string): string {
  if (date === today) return new Date().toISOString();
  const now = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  return zonedToUtc(date, now, timeZone).toISOString();
}

/** Payee memory: the next time this payee is typed, its category and mode come with it. */
function rememberPayee(d: Draft): string | null {
  const name = d.payee.trim();
  if (!name || d.kind === 'transfer') return null;
  const key = payeeKey(name);
  if (!key) return null;
  const stamp = new Date().toISOString();
  const existing = Object.values(useDB.getState().rows.payees).find((p) => !p.deleted_at && p.match_key === key);
  if (existing) {
    patch('payees', existing.id, { category_id: d.category_id, mode_id: d.mode_id, account_id: d.account_id, use_count: existing.use_count + 1, last_used_at: stamp });
    return existing.id;
  }
  const row = { ...rowBase(), name, match_key: key, aliases: [], category_id: d.category_id, mode_id: d.mode_id, account_id: d.account_id, use_count: 1, last_used_at: stamp };
  put('payees', row);
  return row.id;
}

export function saveDraft(d: Draft, opts: { today: string; timeZone: string; editId?: string }): Transaction {
  const state = useDB.getState();
  const payee_id = rememberPayee(d);
  const fields = {
    kind: d.kind,
    amount: d.amount,
    currency: d.currency,
    fx_rate: 1,
    amount_base: d.amount,
    account_id: d.account_id,
    to_account_id: d.kind === 'transfer' ? d.to_account_id : null,
    to_amount: null,
    category_id: d.kind === 'transfer' ? null : d.category_id,
    payee_id,
    payee: d.payee.trim() || null,
    mode_id: d.kind === 'transfer' ? null : d.mode_id,
    note: d.note.trim() || null,
    exclude_from_budget: d.exclude_from_budget,
  };
  let txn: Transaction;
  if (opts.editId && state.rows.transactions[opts.editId]) {
    const before = state.rows.transactions[opts.editId];
    const occurred_at = txnDate(before, opts.timeZone) === d.date ? before.occurred_at : occurredAt(d.date, opts.today, opts.timeZone);
    patch('transactions', opts.editId, { ...fields, occurred_at });
    txn = useDB.getState().rows.transactions[opts.editId];
  } else {
    txn = {
      ...rowBase(),
      ...fields,
      occurred_at: occurredAt(d.date, opts.today, opts.timeZone),
      tags: [],
      status: 'cleared',
      needs_review: false,
      source: 'manual',
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      dedupe_key: null,
      meta: {},
    };
    put('transactions', txn);
  }
  // Remember the account and mode for next time.
  const settings = state.profile?.settings ?? {};
  if (d.kind === 'expense' && (settings.default_account_id !== d.account_id || settings.default_mode_id !== d.mode_id)) {
    patchProfile({ settings: { ...settings, default_account_id: d.account_id, default_mode_id: d.mode_id } });
  }
  return txn;
}
