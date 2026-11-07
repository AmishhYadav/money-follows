import { formatMoney, moneyParts, spokenMoney } from '@core/money.ts';
import type { Currency, NumberFormat } from '@core/types.ts';

/** Plain money text for surfaces such as Quick Add and toasts, honoring the device privacy toggle. */
export function privateMoneyText(
  amount: number,
  currency: Currency | string,
  format: NumberFormat,
  hidden: boolean,
): string {
  if (hidden) return `${moneyParts(0, { currency, format }).symbol}••••`;
  return formatMoney(amount, { currency, format });
}

/** Accessible text that never reads a concealed amount aloud. */
export function spokenAmountText(amount: number, currency: Currency | string, hidden: boolean): string {
  return hidden ? 'Amount hidden' : spokenMoney(amount, currency);
}
