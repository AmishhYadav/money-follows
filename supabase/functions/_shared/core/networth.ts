// Net worth and the running balance of one account.
//
// Balances come from `accountBalances` in ledger.ts and are passed in; nothing here re-derives a
// balance except `accountEntries`, which replays the same `accountEffect` / `settlementEffect`
// so a list can show "balance after" and still end exactly on the ledger's number.
//
// Sign convention (types.ts): an account's balance is signed from the owner's side. A positive
// balance is an asset, a negative one is money owed. `LIABILITY_TYPES` (card, loan, debt) decide
// the wording ("₹12,400 due") and how a list groups them; the arithmetic follows the sign, so an
// overdrawn bank account is a liability and an overpaid card is an asset.

import type {
  Account,
  AccountType,
  Currency,
  LocalDate,
  Minor,
  NetWorthSnapshot,
  Settlement,
  Transaction,
} from './types.ts';
import { LIABILITY_TYPES } from './types.ts';
import { addDays, localDateOf } from './dates.ts';
import { accountEffect, settlementEffect } from './ledger.ts';
import { convert, minorFactor } from './money.ts';

/** Base-currency units per one major unit of a foreign currency ("1 USD = 83.2 INR" is 83.2). */
export type Rates = Record<Currency, number>;

export const isLiabilityType = (type: AccountType): boolean => LIABILITY_TYPES.includes(type);

/** What is owed on an account, as a positive amount (0 when the balance is not negative). */
export const owedOn = (balance: Minor): Minor => (balance < 0 ? -balance : 0);

export interface NetWorth {
  /** Sum of positive balances, base currency. */
  assets: Minor;
  /** Sum of what is owed (negative balances), as a positive number, base currency. */
  liabilities: Minor;
  /** assets − liabilities. */
  net: Minor;
  /** Signed contribution of each account type, base currency. Only types with a counted account. */
  byType: Partial<Record<AccountType, Minor>>;
  /** Signed contribution of each counted account, base currency. */
  byAccount: Map<string, Minor>;
  /** Accounts left out because they hold a currency with no rate. Their balance is not guessed. */
  unconverted: string[];
}

/** Accounts that count: live, not archived, and not switched out of net worth. */
export const countsTowardNetWorth = (a: Account): boolean => !a.deleted_at && !a.archived && a.include_in_net_worth;

export function netWorth(accounts: Account[], balances: Map<string, Minor>, rates: Rates, base: Currency): NetWorth {
  let assets = 0;
  let liabilities = 0;
  const byType: Partial<Record<AccountType, Minor>> = {};
  const byAccount = new Map<string, Minor>();
  const unconverted: string[] = [];
  for (const a of accounts) {
    if (!countsTowardNetWorth(a)) continue;
    const bal = balances.get(a.id) ?? 0;
    let inBase = bal;
    if (a.currency !== base) {
      const rate = rates[a.currency];
      if (!rate || !(rate > 0)) {
        unconverted.push(a.id);
        continue;
      }
      inBase = convert(bal, rate, a.currency, base);
    }
    if (inBase >= 0) assets += inBase;
    else liabilities += -inBase;
    byAccount.set(a.id, inBase);
    byType[a.type] = (byType[a.type] ?? 0) + inBase;
  }
  return { assets, liabilities, net: assets - liabilities, byType, byAccount, unconverted };
}

/**
 * Best-known rate per foreign currency from the newest transaction in it: `fx_rate` is already
 * "base per one major unit". Currencies never used in a transaction have no entry.
 */
export function ratesFromTransactions(txns: Iterable<Transaction>, base: Currency): Rates {
  const newest = new Map<Currency, Transaction>();
  for (const t of txns) {
    if (t.deleted_at || t.currency === base || !(t.fx_rate > 0)) continue;
    const seen = newest.get(t.currency);
    if (!seen || t.occurred_at > seen.occurred_at) newest.set(t.currency, t);
  }
  const out: Rates = {};
  for (const [cur, t] of newest) out[cur] = t.fx_rate;
  return out;
}

/**
 * `fx_rate` and `amount_base` for a transfer. Same-currency transfers of base money are exact.
 * Between currencies the pair of amounts implies the rate when one side is the base currency;
 * otherwise `rates` (or 1) is the best available.
 */
export function transferFx(opts: {
  amount: Minor;
  from: Currency;
  toAmount: Minor | null;
  to: Currency;
  base: Currency;
  rates?: Rates;
}): { fx_rate: number; amount_base: Minor } {
  const { amount, from, toAmount, to, base } = opts;
  if (from === base) return { fx_rate: 1, amount_base: amount };
  if (to === base && toAmount && amount > 0) {
    const rate = toAmount / minorFactor(base) / (amount / minorFactor(from));
    return { fx_rate: rate, amount_base: toAmount };
  }
  const rate = opts.rates?.[from] ?? 1;
  return { fx_rate: rate, amount_base: convert(amount, rate, from, base) };
}

// ─── history ────────────────────────────────────────────────────────────────

export interface NetWorthPoint {
  day: LocalDate;
  assets: Minor;
  liabilities: Minor;
  net: Minor;
}

/** Oldest first. The live point (today's numbers) replaces a snapshot of the same day or follows the last one. */
export function networthSeries(snapshots: Iterable<NetWorthSnapshot>, live: NetWorthPoint | null): NetWorthPoint[] {
  const byDay = new Map<LocalDate, NetWorthPoint>();
  for (const s of snapshots) {
    if (s.deleted_at) continue;
    byDay.set(s.day, { day: s.day, assets: s.assets, liabilities: s.liabilities, net: s.assets - s.liabilities });
  }
  if (live) byDay.set(live.day, live);
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/**
 * Change in net worth over about `days` days: from the newest point at least `days` old (or the
 * oldest point we have, when history is shorter) to the newest point. Null with fewer than 2 points.
 */
export function changeOver(series: NetWorthPoint[], days: number): { since: LocalDate; change: Minor } | null {
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const cutoff = addDays(last.day, -days);
  let base: NetWorthPoint | undefined;
  for (const p of series) {
    if (p.day <= cutoff) base = p;
    else break;
  }
  const from = base ?? series[0];
  if (from.day >= last.day) return null;
  return { since: from.day, change: last.net - from.net };
}

export interface AccountEntry {
  /** `t:<id>` or `s:<id>`, or `opening`. */
  key: string;
  type: 'txn' | 'settlement' | 'opening';
  id: string | null;
  date: LocalDate;
  at: string;
  /** Signed change to this account's balance, in its currency. */
  delta: Minor;
  balanceAfter: Minor;
}

/**
 * Every movement on one account from its opening date, newest first, with the balance after it.
 * The first entry's `balanceAfter` equals this account's balance from `accountBalances`.
 */
export function accountEntries(
  account: Account,
  txns: Iterable<Transaction>,
  settlements: Iterable<Settlement>,
  timeZone: string,
  base: Currency,
): AccountEntry[] {
  const moves: Array<Omit<AccountEntry, 'balanceAfter'>> = [];
  for (const t of txns) {
    if (t.deleted_at) continue;
    const touches = t.account_id === account.id || (t.kind === 'transfer' && t.to_account_id === account.id);
    if (!touches) continue;
    const date = localDateOf(t.occurred_at, timeZone);
    if (date < account.opening_date) continue;
    // The same two halves accountBalances applies: money leaving this account, money arriving in it.
    const out = accountEffect({ ...t, to_account_id: null }, account, base);
    const arriving = t.kind === 'transfer' && t.to_account_id === account.id ? accountEffect({ ...t, account_id: null }, account, base) : 0;
    const delta = out + arriving;
    moves.push({ key: `t:${t.id}`, type: 'txn', id: t.id, date, at: t.occurred_at, delta });
  }
  for (const s of settlements) {
    if (s.deleted_at || s.account_id !== account.id) continue;
    const date = localDateOf(s.occurred_at, timeZone);
    if (date < account.opening_date) continue;
    moves.push({ key: `s:${s.id}`, type: 'settlement', id: s.id, date, at: s.occurred_at, delta: settlementEffect(s, account.id) });
  }
  moves.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : 1));
  let running = account.opening_balance;
  const out: AccountEntry[] = [];
  for (const m of moves) {
    running += m.delta;
    out.push({ ...m, balanceAfter: running });
  }
  out.reverse();
  out.push({
    key: 'opening',
    type: 'opening',
    id: null,
    date: account.opening_date,
    at: `${account.opening_date}T00:00:00Z`,
    delta: account.opening_balance,
    balanceAfter: account.opening_balance,
  });
  return out;
}

/** End-of-day balance for each day with activity, oldest first (the opening day included). For charts. */
export function balanceSeries(entries: AccountEntry[]): Array<{ date: LocalDate; balance: Minor }> {
  const byDay = new Map<LocalDate, Minor>();
  // Entries are newest first: the first one seen for a day is that day's closing balance.
  for (const e of entries) if (!byDay.has(e.date)) byDay.set(e.date, e.balanceAfter);
  return [...byDay.entries()].map(([date, balance]) => ({ date, balance })).sort((a, b) => (a.date < b.date ? -1 : 1));
}
