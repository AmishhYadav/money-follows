// Derived, memoised views of the store for screens.
//
// Zustand selectors here return stored references only (a table's record, the profile); anything
// built from them (filtered lists, maps, totals) is derived with useMemo, so a selector never hands
// React a new object on every render. Work that many screens share (the live transaction list,
// each transaction's local date, account balances) is computed once in DerivedProvider.

import { createContext, createElement, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useDB, type TableName, type TableRow } from './store';
import type { Account, Category, Goal, PaymentMode, Person, Transaction, TransactionLine } from '@core/types.ts';
import { periodOf, shiftPeriod, zonedNow, type Period, type ZonedNow } from '@core/dates.ts';
import { accountBalances, incomeOf, linesByTxn, spendParts, txnDate } from '@core/ledger.ts';
import type { MoneyFormat } from '@core/money.ts';

const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

// ─── profile ───────────────────────────────────────────────────────────────

export function useProfile() {
  return useDB((s) => s.profile);
}

export function useTimeZone(): string {
  return useDB((s) => s.profile?.timezone) ?? deviceZone;
}

export function useBaseCurrency(): string {
  return useDB((s) => s.profile?.base_currency) ?? 'INR';
}

export function useMonthStart(): number {
  return useDB((s) => s.profile?.month_start_day) ?? 1;
}

/** Currency and grouping for <Amount> and formatMoney. */
export function useMoneyFormat(): Required<Pick<MoneyFormat, 'currency' | 'format'>> {
  const currency = useBaseCurrency();
  const format = useDB((s) => s.profile?.number_format) ?? 'indian';
  return useMemo(() => ({ currency, format }), [currency, format]);
}

// ─── tables ────────────────────────────────────────────────────────────────

/** A table's rows by id, deleted ones included (stable reference until the table changes). */
export function useTable<K extends TableName>(table: K): Record<string, TableRow[K]> {
  return useDB((s) => s.rows[table]) as Record<string, TableRow[K]>;
}

const byPosition = <T extends { position: number; name: string }>(a: T, b: T) => a.position - b.position || a.name.localeCompare(b.name);

export function useCategories(opts: { archived?: boolean } = {}): Category[] {
  const rows = useTable('categories');
  return useMemo(
    () => Object.values(rows).filter((c) => !c.deleted_at && (opts.archived || !c.archived)).sort(byPosition),
    [rows, opts.archived],
  );
}

export function useCategoryMap(): Map<string, Category> {
  const rows = useTable('categories');
  return useMemo(() => new Map(Object.values(rows).filter((c) => !c.deleted_at).map((c) => [c.id, c])), [rows]);
}

export function useAccounts(opts: { archived?: boolean } = {}): Account[] {
  const rows = useTable('accounts');
  return useMemo(
    () => Object.values(rows).filter((a) => !a.deleted_at && (opts.archived || !a.archived)).sort(byPosition),
    [rows, opts.archived],
  );
}

export function useModes(): PaymentMode[] {
  const rows = useTable('payment_modes');
  return useMemo(() => Object.values(rows).filter((m) => !m.deleted_at && !m.archived).sort(byPosition), [rows]);
}

export function usePeople(): Person[] {
  const rows = useTable('people');
  return useMemo(() => Object.values(rows).filter((p) => !p.deleted_at && !p.archived).sort((a, b) => a.name.localeCompare(b.name)), [rows]);
}

export function useGoals(): Goal[] {
  const rows = useTable('goals');
  return useMemo(() => Object.values(rows).filter((g) => !g.deleted_at && !g.archived).sort(byPosition), [rows]);
}

// ─── environment ───────────────────────────────────────────────────────────

export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

export const useIsDesktop = () => useMediaQuery('(min-width: 1024px)');

/** Live clock in the user's timezone. Ticks on the minute and when the app returns to the foreground. */
function useClock(): ZonedNow {
  const tz = useTimeZone();
  const [now, setNow] = useState(() => zonedNow(tz));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () =>
      setNow((prev) => {
        const next = zonedNow(tz);
        return next.date === prev.date && next.minutes === prev.minutes ? prev : next;
      });
    const tick = () => {
      update();
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    tick();
    const onVisible = () => document.visibilityState === 'visible' && update();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tz]);
  return now;
}

// ─── shared derived data (computed once, read everywhere) ──────────────────

export interface Ledger {
  /** Live transactions, newest first. */
  txns: Transaction[];
  /** Each live transaction's date in the user's timezone. */
  dateOf: Map<string, string>;
  /** Live category-split lines by transaction id. */
  lines: Map<string, TransactionLine[]>;
  isExpenseCategory: (id: string | null) => boolean;
  /** Current balance per account, in the account's currency. */
  balances: Map<string, number>;
}

interface Derived {
  now: ZonedNow;
  ledger: Ledger;
}

function useBuildLedger(): Ledger {
  const tz = useTimeZone();
  const base = useBaseCurrency();
  const txnRows = useTable('transactions');
  const lineRows = useTable('transaction_lines');
  const catRows = useTable('categories');
  const accRows = useTable('accounts');
  const settleRows = useTable('settlements');

  const { txns, dateOf } = useMemo(() => {
    const list = Object.values(txnRows).filter((t) => !t.deleted_at);
    list.sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : a.occurred_at > b.occurred_at ? -1 : 0));
    const dates = new Map<string, string>();
    for (const t of list) dates.set(t.id, txnDate(t, tz));
    return { txns: list, dateOf: dates };
  }, [txnRows, tz]);

  const lines = useMemo(() => linesByTxn(Object.values(lineRows)), [lineRows]);

  const isExpenseCategory = useMemo(() => {
    const expense = new Set(Object.values(catRows).filter((c) => c.kind === 'expense').map((c) => c.id));
    return (id: string | null) => !!id && expense.has(id);
  }, [catRows]);

  const balances = useMemo(
    () => accountBalances(Object.values(accRows), txns, Object.values(settleRows), tz, base),
    [accRows, txns, settleRows, tz, base],
  );

  return useMemo(() => ({ txns, dateOf, lines, isExpenseCategory, balances }), [txns, dateOf, lines, isExpenseCategory, balances]);
}

const DerivedContext = createContext<Derived | null>(null);

export function DerivedProvider({ children }: { children: ReactNode }) {
  const now = useClock();
  const ledger = useBuildLedger();
  const value = useMemo(() => ({ now, ledger }), [now, ledger]);
  return createElement(DerivedContext.Provider, { value }, children);
}

function useDerived(): Derived {
  const ctx = useContext(DerivedContext);
  if (!ctx) throw new Error('DerivedProvider missing');
  return ctx;
}

export const useNow = () => useDerived().now;
export const useToday = () => useDerived().now.date;
export const useLedger = () => useDerived().ledger;

/** The budget period containing today, shifted by `offset` periods (−1 = last month). */
export function usePeriod(offset = 0): Period {
  const today = useToday();
  const startDay = useMonthStart();
  return useMemo(() => {
    const p = periodOf(today, startDay);
    return offset ? shiftPeriod(p, offset, startDay) : p;
  }, [today, startDay, offset]);
}

export interface PeriodSummary {
  /** My share of spending (refunds netted, transfers and adjustments excluded). */
  spent: number;
  income: number;
  bySpendCategory: Map<string, number>;
  count: number;
}

/** Spending and income inside a period, in the base currency. */
export function usePeriodSummary(period: Period): PeriodSummary {
  const { txns, dateOf, lines, isExpenseCategory } = useLedger();
  return useMemo(() => {
    let spent = 0;
    let income = 0;
    let count = 0;
    const by = new Map<string, number>();
    for (const t of txns) {
      const d = dateOf.get(t.id)!;
      if (d > period.end) continue;
      if (d < period.start) break; // newest first: nothing older can be inside
      count++;
      if (t.exclude_from_budget) continue;
      for (const part of spendParts(t, lines.get(t.id), isExpenseCategory)) {
        spent += part.amount;
        const key = part.category_id ?? '';
        by.set(key, (by.get(key) ?? 0) + part.amount);
      }
      income += incomeOf(t, isExpenseCategory);
    }
    return { spent, income, bySpendCategory: by, count };
  }, [txns, dateOf, lines, isExpenseCategory, period]);
}

