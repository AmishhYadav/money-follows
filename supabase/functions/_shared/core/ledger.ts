// What a transaction means for balances and for spending. Every screen, budget, report and
// the Claude connector go through these, so the numbers agree everywhere.
//
// - Account balance: opening balance + every movement on or after the opening date. Paid-for-
//   others still moves the full amount out of your account.
// - Spending: only your share. Paying ₹900 for three is ₹300 spent (₹600 is owed to you);
//   a friend paying ₹900 for three is still ₹300 spent by you, from no account.
// - A refund is income in an expense category: it reduces that category's spending.
// - Transfers, adjustments and settlements are never spending or income.

import type { Account, Currency, LocalDate, Minor, Settlement, Transaction, TransactionLine } from './types.ts';
import { localDateOf } from './dates.ts';
import { allocate, roundMinor } from './money.ts';

export const alive = <T extends { deleted_at: string | null }>(row: T): boolean => !row.deleted_at;

/** The transaction's amount in `currency`, using the stored base amount when needed. */
export function amountIn(t: Transaction, currency: Currency, base: Currency): Minor {
  if (t.currency === currency) return t.amount;
  if (currency === base) return t.amount_base;
  return t.amount; // no rate to this currency: best effort, keeps balances moving
}

/** Signed change one transaction makes to one account, in that account's currency. */
export function accountEffect(t: Transaction, account: Pick<Account, 'id' | 'currency'>, base: Currency): Minor {
  let effect = 0;
  if (t.account_id === account.id) {
    const amt = amountIn(t, account.currency, base);
    if (t.kind === 'expense' || t.kind === 'transfer') effect -= amt;
    else if (t.kind === 'income' || t.kind === 'adjustment') effect += amt;
  }
  if (t.kind === 'transfer' && t.to_account_id === account.id) {
    effect += t.to_amount ?? amountIn(t, account.currency, base);
  }
  return effect;
}

/** Signed change a settlement makes to the owner's account it names. */
export function settlementEffect(s: Settlement, accountId: string): Minor {
  if (s.account_id !== accountId) return 0;
  if (s.from_person_id === null) return -s.amount; // the owner paid
  if (s.to_person_id === null) return s.amount; // the owner received
  return 0;
}

/** Current balance of every account. Rows dated before an account's opening date don't count. */
export function accountBalances(
  accounts: Account[],
  txns: Iterable<Transaction>,
  settlements: Iterable<Settlement>,
  timeZone: string,
  base: Currency,
): Map<string, Minor> {
  const byId = new Map<string, Account>();
  const out = new Map<string, Minor>();
  for (const a of accounts) {
    byId.set(a.id, a);
    out.set(a.id, a.opening_balance);
  }
  const apply = (accountId: string | null, iso: string, delta: (a: Account) => Minor) => {
    if (!accountId) return;
    const a = byId.get(accountId);
    if (!a) return;
    if (localDateOf(iso, timeZone) < a.opening_date) return;
    out.set(a.id, (out.get(a.id) ?? 0) + delta(a));
  };
  for (const t of txns) {
    if (t.deleted_at) continue;
    apply(t.account_id, t.occurred_at, (a) => accountEffect({ ...t, to_account_id: null }, a, base));
    if (t.kind === 'transfer') apply(t.to_account_id, t.occurred_at, (a) => accountEffect({ ...t, account_id: null }, a, base));
  }
  for (const s of settlements) {
    if (s.deleted_at) continue;
    apply(s.account_id, s.occurred_at, (a) => settlementEffect(s, a.id));
  }
  return out;
}

/** The owner's share of an expense, in the base currency. */
export function myShareBase(t: Transaction): Minor {
  if (t.my_share === null || t.my_share === undefined) return t.amount_base;
  if (t.amount === 0) return 0;
  return roundMinor((t.my_share * t.amount_base) / t.amount);
}

export interface SpendPart {
  category_id: string | null;
  /** Base currency. Positive = spent; negative = refunded. */
  amount: Minor;
}

/**
 * The spending a transaction adds, by category, in the base currency. Expenses count the
 * owner's share (split across category lines when there are any); refunds count negative.
 * `isExpenseCategory` tells refunds (income in an expense category) from real income.
 */
export function spendParts(
  t: Transaction,
  lines: TransactionLine[] | undefined,
  isExpenseCategory: (id: string | null) => boolean,
): SpendPart[] {
  if (t.deleted_at) return [];
  if (t.kind === 'expense') {
    const total = myShareBase(t);
    const live = (lines ?? []).filter((l) => !l.deleted_at);
    if (!live.length) return [{ category_id: t.category_id, amount: total }];
    const parts = allocate(total, live.map((l) => l.amount));
    return live.map((l, i) => ({ category_id: l.category_id, amount: parts[i] }));
  }
  if (t.kind === 'income' && t.category_id && isExpenseCategory(t.category_id)) {
    return [{ category_id: t.category_id, amount: -t.amount_base }];
  }
  return [];
}

/** Income the transaction adds, base currency (0 for refunds, transfers, expenses). */
export function incomeOf(t: Transaction, isExpenseCategory: (id: string | null) => boolean): Minor {
  if (t.deleted_at || t.kind !== 'income') return 0;
  if (t.category_id && isExpenseCategory(t.category_id)) return 0;
  return t.amount_base;
}

/** Group transaction lines by transaction id (only live lines). */
export function linesByTxn(lines: Iterable<TransactionLine>): Map<string, TransactionLine[]> {
  const out = new Map<string, TransactionLine[]>();
  for (const l of lines) {
    if (l.deleted_at) continue;
    const list = out.get(l.transaction_id);
    if (list) list.push(l);
    else out.set(l.transaction_id, [l]);
  }
  for (const list of out.values()) list.sort((a, b) => a.position - b.position);
  return out;
}

export function txnDate(t: Pick<Transaction, 'occurred_at'>, timeZone: string): LocalDate {
  return localDateOf(t.occurred_at, timeZone);
}
