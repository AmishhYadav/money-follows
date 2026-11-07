// Credit-card cycle: where the current statement period starts and ends, what the last statement
// asked for, when it is due and how much of the limit is in use.
//
// A statement closes on `statement_day` (clamped to the month's length, so 31 in February is the
// 28th; no statement day means the last day of the month). Charges up to and including that day
// are on that statement. The bill falls due on the first `due_day` after it (statement 18, due 5
// is the 5th of the next month; statement 5, due 25 is the 25th of the same month).
//
// Balances come from `accountBalances`, never re-derived: the statement balance is the card's
// balance as of the statement date.

import type { Account, Currency, LocalDate, Minor, Settlement, Transaction } from './types.ts';
import { addDays, daysInMonth, diffDays, localDateOf, parts, ymd } from './dates.ts';
import { accountBalances, accountEffect, amountIn, settlementEffect } from './ledger.ts';

export interface CardCycle {
  /** Current cycle, both inclusive. */
  cycleStart: LocalDate;
  cycleEnd: LocalDate;
  /** Charges in the current cycle, net of refunds on the card. Never negative. */
  spent: Minor;
  /** The last statement that closed, inclusive: charges up to this day are on it. */
  statementDate: LocalDate;
  /** What that statement asked for. */
  statementBalance: Minor;
  /** Still unpaid on that statement (payments and refunds since it closed come off), never above what is owed now. */
  dueAmount: Minor;
  /** The date `dueAmount` is due when something is unpaid, else the due date of the cycle in progress. Null without a due day. */
  dueDate: LocalDate | null;
  /** Days from today to `dueDate`: negative when it has passed. */
  daysToDue: number | null;
  /** Something is unpaid and its due date has passed. */
  overdue: boolean;
  /** Owed on the card right now. */
  owed: Minor;
  /** Credit limit minus what is owed (null without a limit). */
  available: Minor | null;
  /** owed ÷ limit, 0 and up (above 1 is over the limit). Null for a missing or zero limit. */
  utilisation: number | null;
}

const clampDay = (y: number, m: number, day: number): number => Math.min(day, daysInMonth(ymd(y, m, 1)));

/** The statement date in the month of `date` (statement day clamped to that month). */
function statementIn(date: LocalDate, statementDay: number | null): LocalDate {
  const [y, m] = parts(date);
  return ymd(y, m, clampDay(y, m, statementDay ?? 31));
}

const monthAfter = (date: LocalDate): LocalDate => {
  const [y, m] = parts(date);
  return m === 12 ? ymd(y + 1, 1, 1) : ymd(y, m + 1, 1);
};
const monthBefore = (date: LocalDate): LocalDate => {
  const [y, m] = parts(date);
  return m === 1 ? ymd(y - 1, 12, 1) : ymd(y, m - 1, 1);
};

/** The cycle that contains `today`, plus the statement date just before it. */
export function cycleOf(statementDay: number | null, today: LocalDate): { start: LocalDate; end: LocalDate; prevEnd: LocalDate } {
  const thisMonth = statementIn(today, statementDay);
  let end: LocalDate;
  let prevEnd: LocalDate;
  if (today <= thisMonth) {
    end = thisMonth;
    prevEnd = statementIn(monthBefore(today), statementDay);
  } else {
    end = statementIn(monthAfter(today), statementDay);
    prevEnd = thisMonth;
  }
  return { start: addDays(prevEnd, 1), end, prevEnd };
}

/** The first `dueDay` strictly after `statementDate` (clamped to short months). */
export function dueAfter(statementDate: LocalDate, dueDay: number): LocalDate {
  const [y, m] = parts(statementDate);
  const same = ymd(y, m, clampDay(y, m, dueDay));
  if (same > statementDate) return same;
  const next = monthAfter(statementDate);
  const [ny, nm] = parts(next);
  return ymd(ny, nm, clampDay(ny, nm, dueDay));
}

export function cardCycle(
  account: Account,
  txns: Iterable<Transaction>,
  today: LocalDate,
  timeZone: string,
  opts: { base?: Currency; settlements?: Iterable<Settlement> } = {},
): CardCycle {
  const base = opts.base ?? account.currency;
  const live = [...txns].filter((t) => !t.deleted_at);
  const settlements = [...(opts.settlements ?? [])].filter((s) => !s.deleted_at);
  const { start, end, prevEnd } = cycleOf(account.statement_day, today);

  const dateOf = (iso: string) => localDateOf(iso, timeZone);
  const balanceOn = (limit: LocalDate): Minor =>
    accountBalances(
      [account],
      live.filter((t) => dateOf(t.occurred_at) <= limit),
      settlements.filter((s) => dateOf(s.occurred_at) <= limit),
      timeZone,
      base,
    ).get(account.id) ?? 0;

  const nowBalance = balanceOn(today);
  const owed = nowBalance < 0 ? -nowBalance : 0;
  // A card added after its last statement has no statement to look at: what was entered as owed is the bill.
  const atStatement = prevEnd < account.opening_date ? account.opening_balance : balanceOn(prevEnd);
  const statementBalance = atStatement < 0 ? -atStatement : 0;

  let spent = 0;
  let creditsSince = 0;
  for (const t of live) {
    const d = dateOf(t.occurred_at);
    if (d < account.opening_date) continue;
    if (d >= start && d <= end && t.account_id === account.id) {
      if (t.kind === 'expense') spent += amountIn(t, account.currency, base);
      else if (t.kind === 'income') spent -= amountIn(t, account.currency, base);
    }
    if (d > prevEnd && d <= today) {
      const eff = accountEffect(t, account, base);
      if (eff > 0) creditsSince += eff;
    }
  }
  for (const s of settlements) {
    const d = dateOf(s.occurred_at);
    if (d < account.opening_date || d <= prevEnd || d > today) continue;
    const eff = settlementEffect(s, account.id);
    if (eff > 0) creditsSince += eff;
  }
  spent = Math.max(0, spent);

  const dueAmount = Math.min(owed, Math.max(0, statementBalance - creditsSince));
  const dueDay = account.due_day;
  const dueDate = dueDay ? dueAfter(dueAmount > 0 ? prevEnd : end, dueDay) : null;
  const daysToDue = dueDate ? diffDays(today, dueDate) : null;
  const limit = account.credit_limit;
  return {
    cycleStart: start,
    cycleEnd: end,
    spent,
    statementDate: prevEnd,
    statementBalance,
    dueAmount,
    dueDate,
    daysToDue,
    overdue: dueAmount > 0 && daysToDue !== null && daysToDue < 0,
    owed,
    available: limit ? limit - owed : null,
    utilisation: limit && limit > 0 ? owed / limit : null,
  };
}
