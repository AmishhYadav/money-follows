import { useCallback, useEffect, useMemo, useState } from 'react';
import { convert } from '@core/money.ts';
import type { Currency, LocalDate, Minor } from '@core/types.ts';
import { useBaseCurrency, useTable } from '@/data/hooks';
import { supabase } from '@/data/supabase';

export interface CurrencyMeta {
  code: Currency;
  name: string;
  symbol: string;
}

export const COMMON_CURRENCIES: readonly CurrencyMeta[] = [
  { code: 'INR', name: 'Indian Rupee', symbol: '₹' },
  { code: 'USD', name: 'US Dollar', symbol: '$' },
  { code: 'EUR', name: 'Euro', symbol: '€' },
  { code: 'GBP', name: 'British Pound', symbol: '£' },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED' },
  { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$' },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$' },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$' },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥' },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF' },
  { code: 'THB', name: 'Thai Baht', symbol: '฿' },
  { code: 'MYR', name: 'Malaysian Ringgit', symbol: 'RM' },
];

export interface FxRow {
  day: LocalDate;
  base: Currency;
  quote: Currency;
  /** Multiply `base` by `rate` to get `quote`. */
  rate: number;
}

/** Reference INR value of 1 unit of each currency when offline and `fx_rates` has no row yet. */
export const FALLBACK_INR_PER_UNIT: Readonly<Record<string, number>> = {
  INR: 1,
  USD: 84.1,
  EUR: 91.2,
  GBP: 108.4,
  AED: 22.9,
  SGD: 63.1,
  CAD: 60.8,
  AUD: 55.2,
  JPY: 0.55,
  CHF: 95.4,
  THB: 2.46,
  MYR: 19.1,
};

const roundRate = (r: number): number => Number(r.toFixed(6));

/**
 * Pure rate lookup from `fx_rates` rows:
 * 1. Identity (`from === to` -> 1)
 * 2. Direct match (`base = from, quote = to`) on or before `date`
 * 3. Inverse match (`base = to, quote = from`) on or before `date`
 * 4. Cross-rate triangulated through `INR`, `EUR` or `USD` on or before `date`
 */
export function lookupFxRate(
  rows: Iterable<FxRow>,
  from: Currency,
  to: Currency,
  date?: LocalDate,
): { rate: number; day: LocalDate | null } | null {
  const src = from.toUpperCase();
  const dst = to.toUpperCase();
  if (src === dst) return { rate: 1, day: date ?? null };

  const valid = [...rows]
    .filter((r) => Number.isFinite(r.rate) && r.rate > 0 && (!date || r.day <= date))
    .sort((a, b) => b.day.localeCompare(a.day));
  if (!valid.length) return null;

  const direct = valid.find((r) => r.base.toUpperCase() === src && r.quote.toUpperCase() === dst);
  if (direct) return { rate: roundRate(direct.rate), day: direct.day };

  const inverse = valid.find((r) => r.base.toUpperCase() === dst && r.quote.toUpperCase() === src);
  if (inverse) return { rate: roundRate(1 / inverse.rate), day: inverse.day };

  for (const pivot of ['INR', 'EUR', 'USD']) {
    if (pivot === src || pivot === dst) continue;
    const leg1 = lookupDirectOrInverse(valid, src, pivot);
    const leg2 = lookupDirectOrInverse(valid, pivot, dst);
    if (leg1 && leg2) {
      const day = leg1.day < leg2.day ? leg1.day : leg2.day;
      return { rate: roundRate(leg1.rate * leg2.rate), day };
    }
  }
  return null;
}

function lookupDirectOrInverse(
  sorted: FxRow[],
  from: Currency,
  to: Currency,
): { rate: number; day: LocalDate } | null {
  const direct = sorted.find((r) => r.base.toUpperCase() === from && r.quote.toUpperCase() === to);
  if (direct) return { rate: direct.rate, day: direct.day };
  const inv = sorted.find((r) => r.base.toUpperCase() === to && r.quote.toUpperCase() === from);
  if (inv) return { rate: 1 / inv.rate, day: inv.day };
  return null;
}

/** Offline fallback rate using `FALLBACK_INR_PER_UNIT` when no server or ledger rate exists. */
export function lookupFallbackRate(from: Currency, to: Currency): number | null {
  const src = from.toUpperCase();
  const dst = to.toUpperCase();
  if (src === dst) return 1;
  const srcInr = FALLBACK_INR_PER_UNIT[src];
  const dstInr = FALLBACK_INR_PER_UNIT[dst];
  if (!srcInr || !dstInr) return null;
  return roundRate(srcInr / dstInr);
}

/** Convert minor units from `from` currency into `to` currency at `rate` (integer minor units out). */
export function convertCurrencyMinor(amount: Minor, from: Currency, to: Currency, rate: number): Minor {
  return convert(amount, rate, from, to);
}

/** Existing base-denominated rows cannot be safely revalued without recording their old currency. */
export function canChangeBaseCurrency(current: string, next: string, hasUnconvertedHistory: boolean): boolean {
  return current.toUpperCase() === next.toUpperCase() || !hasUnconvertedHistory;
}

const FX_CACHE_KEY = 'mf:fx-cache';

function readCachedRows(): FxRow[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FX_CACHE_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FxRow[]) : [];
  } catch {
    return [];
  }
}

function writeCachedRows(rows: FxRow[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(FX_CACHE_KEY, JSON.stringify(rows.slice(0, 400)));
    }
  } catch {}
}

let memoryRows: FxRow[] = readCachedRows();
const listeners = new Set<() => void>();

function notifyFxListeners() {
  for (const fn of listeners) fn();
}

export function getCachedFxRows(): FxRow[] {
  return memoryRows;
}

export function mergeFxRows(incoming: FxRow[]): FxRow[] {
  const byKey = new Map<string, FxRow>();
  for (const r of [...memoryRows, ...incoming]) {
    if (!r.day || !r.base || !r.quote || !Number.isFinite(r.rate) || r.rate <= 0) continue;
    byKey.set(`${r.day}:${r.base.toUpperCase()}:${r.quote.toUpperCase()}`, {
      day: r.day,
      base: r.base.toUpperCase(),
      quote: r.quote.toUpperCase(),
      rate: Number(r.rate),
    });
  }
  memoryRows = [...byKey.values()].sort((a, b) => b.day.localeCompare(a.day));
  writeCachedRows(memoryRows);
  notifyFxListeners();
  return memoryRows;
}

/**
 * Pull recent rows from Supabase `fx_rates`, falling back to frankfurter.app when `fx_rates` is
 * empty or offline.
 */
export interface FxRefreshResult {
  rows: FxRow[];
  refreshed: boolean;
}

export async function refreshFxRates(baseCurrency: Currency = 'INR'): Promise<FxRefreshResult> {
  try {
    const { data, error } = await supabase
      .from('fx_rates')
      .select('day, base, quote, rate')
      .order('day', { ascending: false })
      .limit(200);
    if (!error && data && data.length > 0) {
      const rows = mergeFxRows(
        data.map((r: { day: string; base: string; quote: string; rate: number | string }) => ({
          day: r.day,
          base: r.base,
          quote: r.quote,
          rate: Number(r.rate),
        })),
      );
      if (rows.length) return { rows, refreshed: true };
    }
  } catch {
    // Fall through to frankfurter
  }

  try {
    const base = baseCurrency.toUpperCase();
    const res = await fetch(`https://api.frankfurter.app/latest?from=${encodeURIComponent(base)}`);
    if (res.ok) {
      const payload = (await res.json()) as { date?: string; rates?: Record<string, number> };
      const day = payload.date ?? new Date().toISOString().slice(0, 10);
      const rows: FxRow[] = [];
      for (const [quote, perBase] of Object.entries(payload.rates ?? {})) {
        if (typeof perBase === 'number' && perBase > 0) {
          rows.push({ day, base: quote, quote: base, rate: roundRate(1 / perBase) });
          rows.push({ day, base, quote, rate: roundRate(perBase) });
        }
      }
      if (rows.length) return { rows: mergeFxRows(rows), refreshed: true };
    }
  } catch {
    // Offline: keep cached rows
  }
  return { rows: memoryRows, refreshed: false };
}

export interface UseFxRateResult {
  /** Multiply `from` by `rate` to get `to` (the profile's base currency by default). */
  rate: number | null;
  day: LocalDate | null;
  source: 'identity' | 'table' | 'history' | 'fallback';
  loading: boolean;
  refreshError: string | null;
  refresh: () => Promise<void>;
}

/**
 * React hook returning the conversion rate from `from` currency into `to` (defaults to the
 * owner's `base_currency`) on or before `date`. Consumed by Quick Add's currency chip and
 * Currency settings.
 */
export function useFxRate(from: Currency, date?: LocalDate, to?: Currency): UseFxRateResult {
  const baseCurrency = useBaseCurrency();
  const txnsMap = useTable('transactions');
  const target = (to ?? baseCurrency ?? 'INR').toUpperCase();
  const sourceCurrency = (from || target).toUpperCase();

  const [rows, setRows] = useState<FxRow[]>(() => memoryRows);
  const [loading, setLoading] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setRows(memoryRows);
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setRefreshError(null);
    try {
      const result = await refreshFxRates(target);
      if (!result.refreshed) setRefreshError('Could not refresh exchange rates. Showing saved reference rates when available.');
    } catch {
      setRefreshError('Could not refresh exchange rates. Showing saved reference rates when available.');
    } finally {
      setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    if (sourceCurrency !== target && rows.length === 0) {
      void refresh();
    }
  }, [sourceCurrency, target, rows.length, refresh]);

  const resolved = useMemo((): Omit<UseFxRateResult, 'loading' | 'refresh' | 'refreshError'> => {
    if (sourceCurrency === target) {
      return { rate: 1, day: date ?? null, source: 'identity' };
    }
    const fromTable = lookupFxRate(rows, sourceCurrency, target, date);
    if (fromTable) {
      return { rate: fromTable.rate, day: fromTable.day, source: 'table' };
    }
    // Check recent transactions in the same currency when conversions go to base_currency.
    if (target === (baseCurrency ?? 'INR').toUpperCase()) {
      const recent = Object.values(txnsMap)
        .filter((t) => !t.deleted_at && t.currency.toUpperCase() === sourceCurrency && t.fx_rate > 0)
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))[0];
      if (recent) {
        return {
          rate: roundRate(recent.fx_rate),
          day: recent.occurred_at.slice(0, 10),
          source: 'history',
        };
      }
    }
    const fallback = lookupFallbackRate(sourceCurrency, target);
    return { rate: fallback, day: null, source: 'fallback' };
  }, [sourceCurrency, target, date, rows, txnsMap, baseCurrency]);

  return {
    ...resolved,
    loading,
    refreshError,
    refresh,
  };
}
