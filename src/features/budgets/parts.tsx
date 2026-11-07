// Pieces shared by Home, the Plan panel and the budget screen: the status line, the period bar and
// the swipe between periods.

import { useRef, type PointerEvent } from 'react';
import { CaretLeft, CaretRight, CheckCircle, Warning, WarningCircle } from '@phosphor-icons/react';
import type { BudgetEval, Status } from '@core/budget.ts';
import type { Period } from '@core/dates.ts';
import { fmtDayMonth, fmtMonthKey } from '@core/format.ts';
import { Amount, type AmountProps } from '@/ui/Amount';
import { useMoneyFormat } from '@/data/hooks';
import { roundToUnit } from '@core/budget.ts';
import { haptic } from '@/lib/haptics';
import { paceLine } from './words';

export const STATUS_STYLE: Record<Status, { icon: typeof CheckCircle; cls: string }> = {
  under: { icon: CheckCircle, cls: 'text-good' },
  close: { icon: WarningCircle, cls: 'text-warn' },
  over: { icon: Warning, cls: 'text-bad' },
};

/** Bar tone for a budget: the tint while all is well, warn when close, bad when over. */
export const toneOf = (status: Status, category = false) => (status === 'over' ? 'bad' : status === 'close' ? 'warn' : category ? 'category' : 'tint');

/** Icon + word + one plain sentence. Status is never the colour alone. */
export function StatusLine({ ev, short = false, className = '' }: { ev: Pick<BudgetEval, 'status' | 'word' | 'spent' | 'available' | 'left' | 'pace'>; short?: boolean; className?: string }) {
  const st = STATUS_STYLE[ev.status];
  const line = paceLine(ev);
  const amt = <Whole value={line.amount} size="inherit" tone={false} />;
  return (
    <p className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-subhead ${className}`}>
      <st.icon size={18} weight="fill" className={`shrink-0 ${st.cls}`} aria-hidden />
      <span className={`font-semibold ${st.cls}`}>{ev.word}</span>
      <span className="text-ink-2">
        ·{' '}
        {line.kind === 'below' ? <>{amt} below plan</> : line.kind === 'above' ? <>{amt} above plan</> : line.kind === 'over' ? <>{amt} over{short ? '' : ' budget'}</> : <>{amt} left</>}
      </span>
    </p>
  );
}

/** "November", or "November 2025" for another year. */
export const periodTitle = (period: Period, thisYear: number) => fmtMonthKey(period.month, thisYear);

/** "25 Oct – 24 Nov" for a month that doesn't start on the 1st, else nothing worth adding. */
export function periodRange(period: Period, startDay: number) {
  return startDay === 1 ? null : `${fmtDayMonth(period.start)} – ${fmtDayMonth(period.end)}`;
}

/** Previous / next period buttons (44pt targets). The newest period is the current one. */
export function PeriodButtons({ offset, onChange, className = '' }: { offset: number; onChange: (n: number) => void; className?: string }) {
  const btn = 'pressable relative grid size-9 place-items-center rounded-full bg-surface-2 text-ink before:absolute before:-inset-1 hover:brightness-[0.97] disabled:opacity-30';
  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <button
        type="button"
        className={btn}
        aria-label="Previous month"
        onClick={() => {
          haptic();
          onChange(offset - 1);
        }}
      >
        <CaretLeft size={16} weight="bold" aria-hidden />
      </button>
      <button
        type="button"
        className={btn}
        aria-label="Next month"
        disabled={offset >= 0}
        onClick={() => {
          haptic();
          onChange(offset + 1);
        }}
      >
        <CaretRight size={16} weight="bold" aria-hidden />
      </button>
    </div>
  );
}

/**
 * Horizontal swipe to move between periods. Vertical scrolling stays with the browser
 * (`touch-action: pan-y`), and a swipe must be clearly sideways and about 56px long.
 */
export function useSwipePeriods(offset: number, onChange: (n: number) => void) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  return {
    style: { touchAction: 'pan-y' as const },
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    },
    onPointerUp: (e: PointerEvent) => {
      const s = start.current;
      start.current = null;
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
      // Swiping right reveals the earlier month, like turning back a page.
      if (dx > 0) {
        haptic();
        onChange(offset - 1);
      } else if (offset < 0) {
        haptic();
        onChange(offset + 1);
      }
    },
    onPointerCancel: () => {
      start.current = null;
    },
  };
}

/**
 * A whole-currency amount rounded to the nearest unit. `<Amount fraction="never">` hides the paise,
 * which drops them (₹13,234.60 reads ₹13,234); this rounds first, so every screen shows ₹13,235.
 */
export function Whole({ value, currency, ...rest }: Omit<AmountProps, 'fraction'>) {
  const fmt = useMoneyFormat();
  return <Amount {...rest} value={roundToUnit(value, currency ?? fmt.currency)} currency={currency} fraction="never" />;
}

/** Never render a negative rollover allowance as the denominator in a spending summary. */
export function SpendLabel({ spent, available, showSpent = false }: { spent: number; available: number; showSpent?: boolean }) {
  return (
    <>
      <Whole value={spent} size="inherit" tone={false} />
      {available < 0 ? ' spent' : <>{showSpent ? ' spent' : ''} of <Whole value={available} size="inherit" tone={false} /></>}
    </>
  );
}
