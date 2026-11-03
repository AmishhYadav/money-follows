// A goal's jar: liquid in the goal's colour that rises to the saved fraction, with two slow waves
// on its surface. The level is a transform on a group (eased, motion.css .m-liquid-level); each
// wave is a strip three jars wide sliding sideways inside the clip, so nothing reflows and
// no path is recomputed per frame. Under Reduce Motion the waves stand still.

import { memo, useEffect, useId, useState, type ReactNode } from 'react';
import type { ColorName } from '@core/types.ts';

/** One wave period per `w`, repeated three times: sliding the strip by exactly `w` loops seamlessly. */
function wavePath(w: number, amp: number, h: number): string {
  const q = w / 4;
  let d = `M0 ${amp}`;
  for (let i = 0; i < 3; i++) {
    const x = i * w;
    // Crest reaches y = 0, trough y = 2·amp, around the surface line at y = amp.
    d += ` Q${x + q} ${-amp} ${x + 2 * q} ${amp} T${x + 4 * q} ${amp}`;
  }
  return `${d} V${h} H0 Z`;
}

export const LiquidFill = memo(function LiquidFill({
  value,
  color,
  size = 72,
  shape = 'circle',
  children,
  label,
}: {
  /** 0–1. */
  value: number;
  color: ColorName;
  size?: number;
  shape?: 'circle' | 'jar';
  children?: ReactNode;
  label?: string;
}) {
  const id = useId().replace(/:/g, '');
  const v = Math.max(0, Math.min(1, value));
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(v));
    return () => cancelAnimationFrame(raf);
  }, [v]);
  const w = size;
  const h = size;
  const amp = Math.max(2, size * 0.035);
  // At 0 the surface sits just below the bottom; at 1 just above the top so the waves clear it.
  const level = h + amp - shown * (h + amp * 3);
  const clip =
    shape === 'circle' ? (
      <circle cx={w / 2} cy={h / 2} r={w / 2} />
    ) : (
      <rect x={0} y={0} width={w} height={h} rx={w * 0.26} />
    );
  return (
    <span
      data-c={color}
      className="relative inline-grid place-items-center"
      style={{ width: w, height: h, ['--wave' as string]: `${-w}px` }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="absolute inset-0">
        <defs>
          <clipPath id={`lf${id}`}>{clip}</clipPath>
        </defs>
        <g clipPath={`url(#lf${id})`}>
          <rect width={w} height={h} fill="var(--c-soft)" />
          <g className="m-liquid-level" style={{ transform: `translate3d(0, ${level}px, 0)` }}>
            <g className="m-liquid-wave-2" opacity={0.45}>
              <path d={wavePath(w, amp * 0.8, h + amp * 2)} fill="var(--c)" transform={`translate(${-w * 0.25} 0)`} />
            </g>
            <g className="m-liquid-wave">
              <path d={wavePath(w, amp, h + amp * 2)} fill="var(--c)" />
            </g>
          </g>
        </g>
      </svg>
      {children ? <span className="relative">{children}</span> : null}
    </span>
  );
});
