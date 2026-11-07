// A donut of shares: spending by category. Each slice is a stroked arc of one ring, so the draw-in is
// a sweep (each arc grows along the ring, one after the other) and the scrubbed slice steps out with
// a transform. Tap, drag or hover to pick a slice; the list below the chart picks the same ones, so
// the donut never has to be the only way in. The centre takes any content (the total).

import { useLayoutEffect, useRef, type ReactNode, type PointerEvent } from 'react';
import { haptic } from '@/lib/haptics';
import { donutSegments, fillCategory, fillColor, sliceAt, turnAt, type Fill } from './geometry';

export interface DonutSlice {
  id: string;
  fill: Fill;
  value: number;
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Donut({
  slices,
  size = 208,
  thickness = 26,
  active,
  onActive,
  children,
}: {
  slices: DonutSlice[];
  size?: number;
  thickness?: number;
  active: number | null;
  onActive: (index: number | null) => void;
  /** Sits in the hole. */
  children?: ReactNode;
}) {
  const r = (size - thickness) / 2 - 3;
  const c = 2 * Math.PI * r;
  const segs = donutSegments(slices.map((s) => s.value), c, slices.length > 1 ? 2.5 : 0);
  const values = slices.map((s) => s.value);
  const box = useRef<HTMLDivElement>(null);
  const arcs = useRef<Array<SVGCircleElement | null>>([]);
  const drawn = useRef(false);
  const down = useRef<{ before: number | null; moved: boolean } | null>(null);

  // The first time the slices show, sweep them in around the ring.
  useLayoutEffect(() => {
    if (drawn.current || !slices.length) return;
    drawn.current = true;
    if (reduced()) return;
    arcs.current.forEach((el, i) => {
      const seg = segs[i];
      if (!el || !seg || seg.len <= 0) return;
      el.animate([{ strokeDasharray: `0 ${c}` }, { strokeDasharray: `${seg.len} ${c - seg.len}` }], {
        duration: 560,
        delay: (seg.start / c) * 520,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'backwards',
      });
    });
  });

  const pick = (e: PointerEvent<HTMLDivElement>): number | null => {
    const el = box.current;
    if (!el || !slices.length) return null;
    const rect = el.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    const dist = Math.hypot(dx, dy);
    const scale = rect.width / size;
    // Only the ring (with some give) counts, so a tap in the hole or outside it doesn't pick a slice.
    if (dist < (r - thickness / 2 - 8) * scale || dist > (r + thickness / 2 + 14) * scale) return null;
    return sliceAt(turnAt(dx, dy), values);
  };
  const set = (i: number | null) => {
    if (i !== active) {
      if (i !== null) haptic('tick');
      onActive(i);
    }
  };

  return (
    <div
      ref={box}
      className="relative mx-auto touch-pan-y select-none"
      style={{ width: size, height: size, maxWidth: '100%' }}
      onPointerDown={(e) => {
        const i = pick(e);
        down.current = { before: active, moved: false };
        if (e.pointerType !== 'mouse') e.currentTarget.setPointerCapture(e.pointerId);
        if (i !== null) set(i);
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse' && !down.current) return;
        if (down.current) down.current.moved = true;
        const i = pick(e);
        if (i !== null) set(i);
        else if (e.pointerType === 'mouse') set(null);
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (d && !d.moved && e.pointerType !== 'mouse' && d.before !== null && d.before === pick(e)) onActive(null);
      }}
      onPointerCancel={() => {
        down.current = null;
        onActive(null);
      }}
      onPointerLeave={(e) => e.pointerType === 'mouse' && onActive(null)}
    >
      <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} className="block overflow-visible" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="stroke-surface-2" strokeWidth={thickness} />
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          {slices.map((s, i) => {
            const seg = segs[i];
            if (!seg || seg.len <= 0) return null;
            const on = active === i;
            return (
              <circle
                key={s.id}
                ref={(el) => {
                  arcs.current[i] = el;
                }}
                data-c={fillCategory(s.fill)}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={fillColor(s.fill)}
                strokeWidth={thickness}
                strokeDasharray={`${seg.len} ${c - seg.len}`}
                strokeDashoffset={-seg.start}
                className="[@media(prefers-contrast:more)]:stroke-ink"
                style={{
                  opacity: active === null || on ? 1 : 0.45,
                  transformOrigin: `${size / 2}px ${size / 2}px`,
                  transform: on ? 'scale(1.045)' : 'scale(1)',
                  transition: 'opacity 180ms var(--ease-out), transform 260ms var(--ease-out)',
                }}
              />
            );
          })}
        </g>
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-items-center">
        <div className="max-w-[58%] text-center">{children}</div>
      </div>
    </div>
  );
}
