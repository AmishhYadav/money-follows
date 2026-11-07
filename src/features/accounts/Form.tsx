// Small form pieces for the sheets in this area (native selects keep the iOS wheel and a11y for free).

import type { ReactNode, SelectHTMLAttributes } from 'react';
import { CaretUpDown } from '@phosphor-icons/react';
import { minorDigits } from '@core/money.ts';

/** A select that reads as a value in a list row (`FieldRow` supplies the label). */
export function NativeSelect({ children, className = '', ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <span className="relative flex min-w-0 max-w-full items-center justify-end gap-1">
      <select
        {...rest}
        className={`max-w-full min-w-0 cursor-pointer appearance-none truncate bg-transparent py-2 pr-5 text-right text-body text-ink outline-none [text-align-last:right] focus-visible:text-tint disabled:opacity-45 ${className}`}
      >
        {children}
      </select>
      <CaretUpDown size={14} weight="bold" className="pointer-events-none absolute right-0 text-ink-3" aria-hidden />
    </span>
  );
}

/** Minor units as text for an input: 250050 → "2500.5", 120000 → "1200". */
export function minorToText(minor: number, currency: string): string {
  if (!minor) return '';
  const digits = minorDigits(currency);
  const abs = Math.abs(minor);
  const f = 10 ** digits;
  const whole = Math.floor(abs / f);
  const frac = String(abs - whole * f).padStart(digits, '0').replace(/0+$/, '');
  return `${minor < 0 ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'CAD', 'AUD', 'JPY'];

/** Quiet explanatory line under a group of fields. */
export function FormNote({ children }: { children: ReactNode }) {
  return <p className="mt-2 px-4 text-footnote text-ink-2">{children}</p>;
}
