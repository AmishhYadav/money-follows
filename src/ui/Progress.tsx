// Progress marks: a bar for budgets (with an optional "where you should be by today" tick) and a
// ring for goals. Both fill on the compositor (a transform on the bar, the dash offset on the ring)
// and start empty for one frame so the first fill animates in. Status is never colour alone: the
// screens that use these always print the word too (Under, Close, Over).

import { useEffect, useState, type ReactNode } from 'react';

export type ProgressTone = 'tint' | 'good' | 'warn' | 'bad' | 'category';

const FILL: Record<ProgressTone, string> = {
  tint: 'var(--tint-fill)',
  good: 'var(--color-good)',
  warn: 'var(--color-warn)',
  bad: 'var(--color-bad)',
  category: 'var(--c)',
};

/** Start at 0 for one frame so the value animates in on first show. */
function useEntered(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return on;
}

export function ProgressBar({
  value,
  pace,
  tone = 'tint',
  height = 8,
  label,
  className = '',
}: {
  /** 0–1 (clamped for drawing; over 1 fills the bar). */
  value: number;
  /** Where spending should be by today, 0–1: drawn as a thin tick. */
  pace?: number;
  tone?: ProgressTone;
  height?: number;
  /** Accessible name, e.g. "Food budget". */
  label?: string;
  className?: string;
}) {
  const v = Math.max(0, Math.min(1, value));
  const entered = useEntered();
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      className={`relative overflow-hidden rounded-full bg-surface-2 ${className}`}
      style={{ height }}
    >
      <div
        className="m-fill absolute inset-0 rounded-full"
        style={{ background: FILL[tone], transform: `translateX(${((entered ? v : 0) - 1) * 100}%)` }}
      />
      {pace != null && pace > 0 && pace < 1 ? (
        <span
          aria-hidden
          className="absolute top-0 bottom-0 w-[2px] rounded-full bg-ink/70 shadow-[0_0_0_1.5px_var(--color-surface)]"
          style={{ left: `calc(${pace * 100}% - 1px)` }}
        />
      ) : null}
    </div>
  );
}

export function Ring({
  value,
  size = 56,
  stroke = 6,
  tone = 'tint',
  className = '',
  children,
}: {
  value: number;
  size?: number;
  stroke?: number;
  tone?: ProgressTone;
  className?: string;
  children?: ReactNode;
}) {
  const v = Math.max(0, Math.min(1, value));
  const entered = useEntered();
  const r = (size - stroke) / 2;
  return (
    <span className={`relative inline-grid place-items-center ${className}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-surface-2)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={FILL[tone]}
          strokeWidth={stroke}
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray="1 1"
          strokeDashoffset={1 - (entered ? v : 0)}
          className="m-ring"
          opacity={v === 0 ? 0 : 1}
        />
      </svg>
      {children ? <span className="absolute inset-0 grid place-items-center">{children}</span> : null}
    </span>
  );
}
