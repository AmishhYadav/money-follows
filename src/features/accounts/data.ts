// Writes for accounts: add, edit, archive, delete, reconcile, transfer and order. Pure store
// functions (no React), so tests can run them. Screens call these, then show the Undo toast.

import { zonedToUtc } from '@core/dates.ts';
import { txnDate } from '@core/ledger.ts';
import { transferFx, type Rates } from '@core/networth.ts';
import type { Account, AccountType, ColorName, Currency, LocalDate, Minor, Transaction } from '@core/types.ts';
import { patch, patchProfile, put, remove, rowBase, useDB } from '@/data/store';

/** The editable fields of an account. `opening_balance` is signed: money owed is negative. */
export interface AccountInput {
  name: string;
  type: AccountType;
  currency: Currency;
  opening_balance: Minor;
  opening_date: LocalDate;
  credit_limit: Minor | null;
  statement_day: number | null;
  due_day: number | null;
  institution: string | null;
  last4: string | null;
  color: ColorName;
  icon: string;
  default_mode_id: string | null;
  include_in_net_worth: boolean;
  note: string | null;
}

/** Card, loan and other debt accounts take "amount owed" as a positive number; it is stored negative. */
export const takesOwed = (type: AccountType): boolean => type === 'credit_card' || type === 'loan' || type === 'liability';

const liveAccounts = () => Object.values(useDB.getState().rows.accounts).filter((a) => !a.deleted_at);

function clean(input: AccountInput): AccountInput {
  return {
    ...input,
    name: input.name.trim().slice(0, 60),
    institution: input.institution?.trim() ? input.institution.trim().slice(0, 60) : null,
    last4: input.last4 && /^\d{4}$/.test(input.last4) ? input.last4 : null,
    note: input.note?.trim() ? input.note.trim().slice(0, 500) : null,
    credit_limit: input.type === 'credit_card' ? input.credit_limit : null,
    statement_day: input.type === 'credit_card' ? input.statement_day : null,
    due_day: input.type === 'credit_card' ? input.due_day : null,
  };
}

export function createAccount(input: AccountInput): Account {
  const accounts = liveAccounts();
  const position = accounts.reduce((m, a) => Math.max(m, a.position), -1) + 1;
  const row: Account = { ...rowBase(), ...clean(input), archived: false, position };
  put('accounts', row);
  return row;
}

export function updateAccount(id: string, input: AccountInput): void {
  patch('accounts', id, clean(input));
}

/** Everything that points at an account, so screens can say what archiving or deleting affects. */
export function accountUsage(accountId: string): { transactions: number; settlements: number; total: number } {
  const { rows } = useDB.getState();
  let transactions = 0;
  for (const t of Object.values(rows.transactions)) {
    if (!t.deleted_at && (t.account_id === accountId || t.to_account_id === accountId)) transactions++;
  }
  let settlements = 0;
  for (const s of Object.values(rows.settlements)) if (!s.deleted_at && s.account_id === accountId) settlements++;
  return { transactions, settlements, total: transactions + settlements };
}

/**
 * Hide an account from pickers (its history stays). If Quick Add would have defaulted to it, it
 * forgets that. Returns what to pass to `unarchiveAccount` for Undo.
 */
export function archiveAccount(id: string): { wasDefault: boolean } {
  patch('accounts', id, { archived: true });
  const settings = useDB.getState().profile?.settings ?? {};
  const wasDefault = settings.default_account_id === id;
  if (wasDefault) patchProfile({ settings: { ...settings, default_account_id: null } });
  return { wasDefault };
}

export function unarchiveAccount(id: string, undo?: { wasDefault: boolean }): void {
  patch('accounts', id, { archived: false });
  if (undo?.wasDefault) {
    const settings = useDB.getState().profile?.settings ?? {};
    patchProfile({ settings: { ...settings, default_account_id: id } });
  }
}

/** Delete an account that has no history. One with history can only be archived. Returns the Undo stamp. */
export function deleteAccount(id: string): string | null {
  if (accountUsage(id).total > 0) return null;
  return remove('accounts', id);
}

export function reorderAccounts(ids: string[]): void {
  const rows = useDB.getState().rows.accounts;
  ids.forEach((id, i) => {
    if (rows[id] && rows[id].position !== i) patch('accounts', id, { position: i });
  });
}

/** Today keeps the exact moment; another day keeps the current clock time on that day. */
export function instantFor(date: LocalDate, today: LocalDate, timeZone: string): string {
  if (date === today) return new Date().toISOString();
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  return zonedToUtc(date, clock, timeZone).toISOString();
}

function baseTransaction(): Omit<Transaction, 'kind' | 'amount' | 'currency' | 'fx_rate' | 'amount_base' | 'occurred_at' | 'note' | 'account_id' | 'to_account_id' | 'to_amount'> {
  return {
    ...rowBase(),
    category_id: null,
    payee_id: null,
    payee: null,
    mode_id: null,
    tags: [],
    status: 'cleared',
    needs_review: false,
    source: 'manual',
    recurring_id: null,
    goal_id: null,
    group_id: null,
    paid_by_person_id: null,
    my_share: null,
    exclude_from_budget: false,
    dedupe_key: null,
    meta: {},
  };
}

/**
 * "The bank says X": one adjustment for the difference. It moves this account's balance and
 * nothing else (never spending or income). Returns null when the balance already matches.
 * Undo is `remove('transactions', id)`.
 */
export function reconcileAccount(opts: {
  account: Account;
  /** What Money Follows shows now (from the ledger). */
  current: Minor;
  /** What the bank says, signed like a balance (owed is negative). */
  target: Minor;
  note?: string;
  base: Currency;
  rate?: number;
}): Transaction | null {
  const { account, current, target, base } = opts;
  const diff = target - current;
  if (diff === 0) return null;
  const amount_base = account.currency === base ? diff : Math.round(diff * (opts.rate ?? 1));
  const note = opts.note?.trim();
  const txn: Transaction = {
    ...baseTransaction(),
    kind: 'adjustment',
    amount: diff,
    currency: account.currency,
    fx_rate: account.currency === base ? 1 : (opts.rate ?? 1),
    amount_base,
    account_id: account.id,
    to_account_id: null,
    to_amount: null,
    occurred_at: new Date().toISOString(),
    note: note ? note.slice(0, 500) : 'Matched to the bank',
    meta: { reconciled: true, before: current, after: target },
  };
  put('transactions', txn);
  return txn;
}

/** A transfer is a movement between two accounts: never spending, never income. */
export function saveTransfer(opts: {
  from: Account;
  to: Account;
  /** Leaving `from`, in its currency. */
  amount: Minor;
  /** Arriving in `to`, in its currency. Required (and used) when the currencies differ. */
  toAmount: Minor | null;
  date: LocalDate;
  today: LocalDate;
  timeZone: string;
  note?: string;
  base: Currency;
  rates?: Rates;
}): Transaction {
  const { from, to, amount, base } = opts;
  if (from.id === to.id) throw new Error('A transfer needs two different accounts');
  if (!(amount > 0)) throw new Error('A transfer needs an amount above zero');
  const cross = from.currency !== to.currency;
  if (cross && !(opts.toAmount && opts.toAmount > 0)) throw new Error('Enter what arrives in the other currency');
  const toAmount = cross ? opts.toAmount : null;
  const fx = transferFx({ amount, from: from.currency, toAmount, to: to.currency, base, rates: opts.rates });
  const note = opts.note?.trim();
  const txn: Transaction = {
    ...baseTransaction(),
    kind: 'transfer',
    amount,
    currency: from.currency,
    fx_rate: fx.fx_rate,
    amount_base: fx.amount_base,
    account_id: from.id,
    to_account_id: to.id,
    to_amount: toAmount,
    occurred_at: instantFor(opts.date, opts.today, opts.timeZone),
    note: note ? note.slice(0, 500) : null,
  };
  put('transactions', txn);
  return txn;
}

/** The local date a transaction row falls on (for lists that group by day). */
export const dateOfTxn = (t: Pick<Transaction, 'occurred_at'>, timeZone: string): LocalDate => txnDate(t, timeZone);
