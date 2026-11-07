// Every money value on screen goes through <Amount>. It owns the number typography (SF Rounded,
// tabular figures, the ₹ set small and raised and the paise dimmed on big amounts), the colour of
// money direction (income green with "+", spending in ink with no sign, transfers muted), the
// "hide amounts" mask, the rolling digits, and what VoiceOver reads ("plus 5,000 rupees").

import { memo, useCallback } from 'react';
import { formatCompact, moneyParts, spokenMoney } from '@core/money.ts';
import { useMoneyFormat } from '@/data/hooks';
import { usePrefs } from '@/lib/prefs';
import { RollingText } from './fx/RollingAmount';

export type AmountKind = 'expense' | 'income' | 'transfer' | 'neutral';
export type AmountSize = 'hero' | 'large' | 'title' | 'body' | 'inherit';

export interface AmountProps {
  /** Minor units (paise). For expense/income/transfer pass the magnitude; the kind sets sign and colour. */
  value: number;
  currency?: string;
  kind?: AmountKind;
  size?: AmountSize;
  fraction?: 'auto' | 'always' | 'never';
  /** ₹1.2L style. */
  compact?: boolean;
  /** Digits roll when the value changes. */
  roll?: boolean;
  /** Colour by kind (income green, transfer muted). Off: inherits the text colour. */
  tone?: boolean;
  /** Read after the amount by VoiceOver, e.g. "spent this month". */
  context?: string;
  className?: string;
}

const SIZE: Record<AmountSize, string> = {
  hero: 'num-display leading-[1.02]',
  large: 'num-display text-large',
  title: 'num-money font-semibold text-title3',
  body: 'num-money font-medium',
  inherit: 'num-money',
};

/** Hero amounts step down as they get longer so ₹12,34,56,789 still fits a phone. */
function heroSize(len: number): string {
  if (len <= 7) return 'clamp(2.75rem, 13vw, 3.5rem)';
  if (len <= 10) return 'clamp(2.25rem, 10.5vw, 3rem)';
  return 'clamp(1.85rem, 8.5vw, 2.5rem)';
}

export const Amount = memo(function Amount({
  value,
  currency,
  kind = 'neutral',
  size = 'body',
  fraction = 'auto',
  compact = false,
  roll = false,
  tone = true,
  context,
  className = '',
}: AmountProps) {
  const fmt = useMoneyFormat();
  const hidden = usePrefs((s) => s.hideAmounts);
  const cur = currency ?? fmt.currency;
  const signed = kind === 'neutral' ? value : Math.abs(value);
  const signMode = kind === 'income' ? 'always' : kind === 'neutral' ? 'negative' : 'never';
  const p = moneyParts(signed, { currency: cur, format: fmt.format, fraction, sign: signMode });
  const big = size === 'hero' || size === 'large';

  const color = !tone ? '' : kind === 'income' && value !== 0 ? 'text-income' : kind === 'transfer' ? 'text-ink-2' : '';
  const spoken = hidden
    ? 'Amount hidden'
    : `${kind === 'income' && value !== 0 ? 'plus ' : ''}${spokenMoney(signed, cur)}${context ? `, ${context}` : ''}`;

  let body;
  if (hidden) {
    body = (
      <>
        <CurrencySign big={big}>{p.symbol}</CurrencySign>
        <span className="tracking-[0.08em]">••••</span>
      </>
    );
  } else if (compact) {
    const text = formatCompact(signed, { currency: cur, format: fmt.format, sign: signMode });
    body = roll ? <RollingText text={text} /> : text;
  } else {
    const whole = p.whole;
    body = (
      <>
        {p.sign ? <span className={big ? 'mr-[0.04em]' : ''}>{p.sign}</span> : null}
        <CurrencySign big={big}>{p.symbol}</CurrencySign>
        {roll ? <RollingText text={whole} /> : whole}
        {p.fraction ? (
          big ? (
            <span className="ml-[0.02em] align-[0.42em] text-[0.5em] font-semibold text-ink-2">
              {p.decimal}
              {p.fraction}
            </span>
          ) : (
            <span>
              {p.decimal}
              {p.fraction}
            </span>
          )
        ) : null}
      </>
    );
  }

  const style = size === 'hero' ? { fontSize: heroSize(p.whole.length + (p.fraction ? 2 : 0)) } : undefined;
  return (
    <span className={`inline-block whitespace-nowrap ${SIZE[size]} ${color} ${className}`} style={style}>
      <span aria-hidden>{body}</span>
      <span className="sr-only">{spoken}</span>
    </span>
  );
});

function CurrencySign({ big, children }: { big: boolean; children: string }) {
  if (!big) return <span>{children}</span>;
  // Set small and raised so the digits carry the weight.
  return <span className="mr-[0.03em] inline-block align-[0.36em] text-[0.56em] font-semibold">{children}</span>;
}

/** Plain-text amount for places that can't hold markup (toasts, share text, chart labels). */
export function useMoneyText() {
  const fmt = useMoneyFormat();
  const hidden = usePrefs((s) => s.hideAmounts);
  return useCallback(
    (minor: number, opts: { compact?: boolean; sign?: 'negative' | 'always' | 'never'; currency?: string } = {}) => {
      const cur = opts.currency ?? fmt.currency;
      if (hidden) return `${moneyParts(0, { currency: cur, format: fmt.format }).symbol}••••`;
      const o = { currency: cur, format: fmt.format, sign: opts.sign };
      if (opts.compact) return formatCompact(minor, o);
      const p = moneyParts(minor, o);
      return `${p.sign}${p.symbol}${p.whole}${p.fraction ? p.decimal + p.fraction : ''}`;
    },
    [fmt.currency, fmt.format, hidden],
  );
}
