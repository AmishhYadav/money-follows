import { convert } from '@core/money.ts';
import type { Currency, LocalDate, Minor } from '@core/types.ts';
import { getCachedFxRows, lookupFallbackRate, lookupFxRate } from '@/features/settings/fx';

/** Convert a transaction's own share into a goal currency through the profile base currency. */
export function amountInGoalCurrency(
  amount: Minor,
  transactionCurrency: Currency,
  transactionToBaseRate: number,
  goalCurrency: Currency,
  baseCurrency: Currency,
  date?: LocalDate,
): Minor | null {
  const source = transactionCurrency.toUpperCase();
  const base = baseCurrency.toUpperCase();
  const target = goalCurrency.toUpperCase();
  if (source === target) return amount;

  const sourceToBase = source === base ? 1 : transactionToBaseRate;
  if (!Number.isFinite(sourceToBase) || sourceToBase <= 0) return null;
  if (target === base) return convert(amount, sourceToBase, source, base);

  const goalToBase = lookupFxRate(getCachedFxRows(), target, base, date)?.rate ?? lookupFallbackRate(target, base);
  if (!goalToBase || !Number.isFinite(goalToBase)) return null;
  return convert(amount, sourceToBase / goalToBase, source, target);
}
