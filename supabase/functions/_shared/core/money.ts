// Money as integer minor units (paise for INR). Parsing never goes through floats;
// formatting follows the owner's number format (Indian lakh/crore grouping or international).

import type { Currency, Minor, NumberFormat } from './types.ts';

const digitsCache = new Map<string, number>();

/** Decimal places of a currency's minor unit (INR 2, JPY 0, KWD 3). */
export function minorDigits(currency: Currency): number {
  let d = digitsCache.get(currency);
  if (d === undefined) {
    try {
      d = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    } catch {
      d = 2;
    }
    digitsCache.set(currency, d);
  }
  return d;
}

export function minorFactor(currency: Currency): number {
  return 10 ** minorDigits(currency);
}

/** Round half away from zero, the way people round money by hand. */
export function roundMinor(x: number): Minor {
  if (!Number.isFinite(x)) return 0;
  const r = Math.round(Math.abs(x) + 1e-9);
  return x < 0 ? -r : r;
}

/**
 * "1,245.50" / "1245.5" / "-80" / "₹ 2,000" → minor units, exactly. Returns null when the text
 * isn't a plain amount or has more decimals than the currency allows.
 */
export function parseAmount(text: string, currency: Currency = 'INR'): Minor | null {
  const digits = minorDigits(currency);
  const sym = currencySymbol(currency);
  let s = text.replace(/[\s,₹$€£¥]|rs\.?|inr/gi, '');
  if (sym && s.includes(sym)) s = s.replaceAll(sym, '');
  if (currency && s.toUpperCase().includes(currency.toUpperCase())) {
    s = s.replace(new RegExp(currency, 'gi'), '');
  }
  const m = /^(-)?(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) return null;
  const frac = m[3] ?? '';
  if (frac.length > digits) {
    // Accept extra zeros ("12.500") but not real extra precision.
    if (/[1-9]/.test(frac.slice(digits))) return null;
  }
  const whole = m[2] || '0';
  const fracPadded = (frac + '0'.repeat(digits)).slice(0, digits);
  const value = Number(whole) * 10 ** digits + (digits ? Number(fracPadded) : 0);
  if (!Number.isSafeInteger(value)) return null;
  return m[1] ? -value : value;
}

/** Minor units → major units as a number (display and charts only; never store this). */
export function toMajor(minor: Minor, currency: Currency = 'INR'): number {
  return minor / minorFactor(currency);
}

/** Major units → minor units, rounded. For values that are already numbers (rates, charts). */
export function fromMajor(major: number, currency: Currency = 'INR'): Minor {
  return roundMinor(major * minorFactor(currency));
}

/**
 * Convert with a rate (from-currency × rate = to-currency), handling different minor digits.
 * Throws a RangeError on a missing, NaN, zero or negative rate between different currencies: a bad
 * rate must stop the write, never quietly book ₹0.
 */
export function convert(minor: Minor, rate: number, from: Currency, to: Currency): Minor {
  if (from === to) return minor;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw new RangeError(`No usable exchange rate from ${from} to ${to} (got ${String(rate)}).`);
  }
  return roundMinor((minor / minorFactor(from)) * rate * minorFactor(to));
}

/** Reference INR value of 1 unit of each currency when offline or when no live rate exists. */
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

export const roundRate = (r: number): number => Number(r.toFixed(6));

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

export function sum(values: Iterable<Minor>): Minor {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

/**
 * Split `total` into integer parts proportional to `weights` (largest remainder method).
 * The parts always add up to `total` exactly; leftover paise go to the largest fractions,
 * ties to the earliest index, so the same input always gives the same split.
 */
export function allocate(total: Minor, weights: number[]): Minor[] {
  if (!weights.length) return [];
  if (!Number.isFinite(total)) return weights.map(() => 0);
  const cleanWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const wsum = cleanWeights.reduce((a, w) => a + w, 0);
  if (wsum <= 0) {
    const parts = weights.map(() => 0);
    parts[0] = total;
    return parts;
  }
  const raw = cleanWeights.map((w) => (abs * w) / wsum);
  const parts = raw.map((r) => Math.floor(r + 1e-9));
  let left = abs - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r + 1e-9) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) parts[order[k].i] += 1;
  return parts.map((p) => p * sign);
}

/** Split evenly: 1000 paise in 3 → [334, 333, 333]. */
export function splitEven(total: Minor, n: number): Minor[] {
  return allocate(total, Array.from({ length: Math.max(1, n) }, () => 1));
}

// ─── formatting ─────────────────────────────────────────────────────────────

export interface MoneyFormat {
  currency?: Currency;
  format?: NumberFormat;
  /** 'auto' shows paise only when there are some; 'always' / 'never' force it. */
  fraction?: 'auto' | 'always' | 'never';
  /** 'negative' (default) prefixes only negatives; 'always' adds "+" to positives; 'never' drops signs. */
  sign?: 'negative' | 'always' | 'never';
}

export interface MoneyParts {
  sign: '' | '+' | '−';
  symbol: string;
  /** Grouped whole part: "1,20,000" */
  whole: string;
  /** Fraction digits without the point ("50"), or '' when hidden. */
  fraction: string;
  decimal: string;
}

const nfCache = new Map<string, Intl.NumberFormat>();
function nf(locale: string, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = locale + JSON.stringify(opts);
  let f = nfCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, opts);
    nfCache.set(key, f);
  }
  return f;
}

const localeFor = (format: NumberFormat = 'indian') => (format === 'indian' ? 'en-IN' : 'en-US');

/** "₹" for INR, "$" for USD, "AED" style codes where no narrow symbol exists. */
export function currencySymbol(currency: Currency = 'INR', format: NumberFormat = 'indian'): string {
  try {
    const parts = nf(localeFor(format), { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0);
    return parts.find((p) => p.type === 'currency')?.value ?? currency;
  } catch {
    return currency;
  }
}

export function moneyParts(minor: Minor, opts: MoneyFormat = {}): MoneyParts {
  const currency = opts.currency ?? 'INR';
  const digits = minorDigits(currency);
  const abs = Math.abs(minor);
  const factor = 10 ** digits;
  // 'never' rounds to the nearest whole unit (₹2,859.79 reads ₹2,860), never truncates.
  const wholeUnits = opts.fraction === 'never' ? Math.floor((abs + factor / 2) / factor) : Math.floor(abs / factor);
  const fracUnits = opts.fraction === 'never' ? 0 : abs - wholeUnits * factor;
  const showFraction = digits > 0 && (opts.fraction === 'always' || (opts.fraction !== 'never' && fracUnits !== 0));
  const signMode = opts.sign ?? 'negative';
  const sign: MoneyParts['sign'] =
    signMode === 'never' ? '' : minor < 0 ? '−' : signMode === 'always' && minor > 0 ? '+' : '';
  return {
    sign,
    symbol: currencySymbol(currency, opts.format),
    whole: nf(localeFor(opts.format), { maximumFractionDigits: 0 }).format(wholeUnits),
    fraction: showFraction ? String(fracUnits).padStart(digits, '0') : '',
    decimal: '.',
  };
}

/** "₹1,20,000", "−₹240.50", "+₹5,000" */
export function formatMoney(minor: Minor, opts: MoneyFormat = {}): string {
  const p = moneyParts(minor, opts);
  return `${p.sign}${p.symbol}${p.whole}${p.fraction ? p.decimal + p.fraction : ''}`;
}

/**
 * Short amounts for chips, chart axes and tight spaces.
 * Indian: ₹950, ₹12.5K, ₹1.2L, ₹3.4Cr. International: $950, $12.5K, $1.2M, $3.4B.
 */
export function formatCompact(minor: Minor, opts: MoneyFormat = {}): string {
  const currency = opts.currency ?? 'INR';
  const major = Math.abs(toMajor(minor, currency));
  const symbol = currencySymbol(currency, opts.format);
  const sign = (opts.sign ?? 'negative') === 'never' ? '' : minor < 0 ? '−' : opts.sign === 'always' && minor > 0 ? '+' : '';
  const steps: Array<[number, string]> =
    (opts.format ?? 'indian') === 'indian'
      ? [[1e7, 'Cr'], [1e5, 'L'], [1e3, 'K']]
      : [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (const [size, suffix] of steps) {
    if (major >= size) {
      const v = major / size;
      const text = v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
      return `${sign}${symbol}${text}${suffix}`;
    }
  }
  return `${sign}${symbol}${Math.round(major)}`;
}

/** Spoken form for VoiceOver: "minus 240 rupees 50 paise". */
export function spokenMoney(minor: Minor, currency: Currency = 'INR'): string {
  const digits = minorDigits(currency);
  const abs = Math.abs(minor);
  const factor = 10 ** digits;
  const whole = Math.floor(abs / factor);
  const frac = abs - whole * factor;
  const unit = currency === 'INR' ? (whole === 1 ? 'rupee' : 'rupees') : currency;
  const sub = currency === 'INR' ? 'paise' : '';
  const text = `${whole.toLocaleString('en-IN')} ${unit}${frac ? ` ${frac} ${sub}`.trimEnd() : ''}`;
  return minor < 0 ? `minus ${text}` : text;
}
