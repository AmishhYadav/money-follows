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

// A figure with a currency marker inside free text: ₹22,862 · Rs. 450.50 · INR 85,000 · $12 · ₹1.2L · ₹3.4 Cr
const MONEY_IN_TEXT = /(₹|Rs\.?|INR|USD|EUR|GBP|AED|SGD|[$€£¥])\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:L|Cr|K|k|lakhs?|crores?)\b)?/g;

/**
 * Hide amounts for free text the app did not format itself (Claude's saved notes): every figure
 * that carries a currency marker becomes dots. Plain numbers without a marker are left alone.
 */
export function maskMoneyInText(text: string, hidden: boolean): string {
  if (!hidden) return text;
  return text.replace(MONEY_IN_TEXT, (_match, symbol: string) => `${symbol}${/^[A-Za-z]/.test(symbol) ? ' ' : ''}••••`);
}

/** Accessible text that never reads a concealed amount aloud. */
export function spokenAmountText(amount: number, currency: Currency | string, hidden: boolean): string {
  return hidden ? 'Amount hidden' : spokenMoney(amount, currency);
}

/** Quick Add keeps the entered expression private, including while it is only partially valid. */
export function privateExpressionText(expression: string, hasExpression: boolean, hidden: boolean): string {
  return hidden && hasExpression ? '••••' : expression;
}

export function quickAddSpokenAmount(
  amount: number | null,
  currency: Currency | string,
  hidden: boolean,
  hasExpression: boolean,
): string {
  if (amount !== null && amount !== 0) return spokenAmountText(amount, currency, hidden);
  return hidden && hasExpression ? 'Amount hidden' : 'Amount, empty';
}
