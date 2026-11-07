// A calendar of daily spending in the brand tint, darker for more. A month is a week-per-row grid
// with the date in each square; a longer window is a column per week with no numbers. Tap or drag
// across it to read a day. Levels are quartiles of the days that had spending (set in core/reports).

import { useMemo, useRef, type PointerEvent } from 'react';
import { monthName } from '@core/format.ts';
import type { LocalDate, Weekday } from '@core/types.ts';
import { haptic } from '@/lib/haptics';
import { calendarGrid, HEAT_LEVELS } from './geometry';
import { Scrub } from './Scrub';

export interface HeatDay {
  date: LocalDate;
  /** 0 = nothing spent. */
  level: 0 | 1 | 2 | 3 | 4;
}

const INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function Heatmap({
  days,
  weekStart,
  layout,
  active,
  onActive,
  label,
  valueText,
}: {
  days: HeatDay[];
  /** 1 = Monday … 7 = Sunday. */
  weekStart: Weekday;
  layout: 'month' | 'weeks';
  active: number | null;
  onActive: (index: number | null) => void;
  label: string;
  valueText: (index: number) => string;
}) {
  const grid = useMemo(() => calendarGrid(days.map((d) => d.date), weekStart, layout), [days, weekStart, layout]);
  const gridEl = useRef<HTMLDivElement>(null);
  const down = useRef<{ before: number | null; moved: boolean } | null>(null);
  const gap = layout === 'month' ? 6 : 3;
  const radius = layout === 'month' ? 10 : 3;

  // The day under the pointer: squares are equal, so one stride covers both axes.
  const dayAt = (e: PointerEvent): number | null => {
    const el = gridEl.current;
    if (!el || !grid.cols) return null;
    const r = el.getBoundingClientRect();
    const stride = (r.width + gap) / grid.cols;
    const col = Math.floor((e.clientX - r.left) / stride);
    const row = Math.floor((e.clientY - r.top) / stride);
    if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) return null;
    return grid.cells.find((c) => c.col === col && c.row === row)?.i ?? null;
  };
  const pick = (i: number | null) => {
    if (i !== null && i !== active) {
      haptic('tick');
      onActive(i);
    }
  };

  // Month names above a long window, at the week each month begins, unless two would touch.
  const marks = useMemo(() => {
    if (layout !== 'weeks') return [];
    const out: Array<{ col: number; text: string }> = [];
    for (const c of grid.cells) {
      const date = days[c.i].date;
      if (c.i !== 0 && !date.endsWith('-01')) continue;
      if (out.length && c.col - out[out.length - 1].col < 3) out.pop();
      out.push({ col: c.col, text: monthName(Number(date.slice(5, 7)), true) });
    }
    return out;
  }, [layout, grid, days]);

  const cols = grid.cols || 1;
  const template = `repeat(${cols}, minmax(0, 1fr))`;
  return (
    <div
      className={`relative touch-pan-y select-none ${layout === 'month' ? 'mx-auto max-w-[440px]' : ''}`}
      onPointerDown={(e) => {
        down.current = { before: active, moved: false };
        if (e.pointerType !== 'mouse') e.currentTarget.setPointerCapture(e.pointerId);
        pick(dayAt(e));
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse' && !down.current) return;
        if (down.current) down.current.moved = true;
        pick(dayAt(e));
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (d && !d.moved && e.pointerType !== 'mouse' && d.before !== null && d.before === dayAt(e)) onActive(null);
      }}
      onPointerCancel={() => {
        down.current = null;
        onActive(null);
      }}
      onPointerLeave={(e) => e.pointerType === 'mouse' && onActive(null)}
    >
      <div aria-hidden className="mb-1.5 grid text-caption text-ink-2" style={{ gridTemplateColumns: template, columnGap: gap, minHeight: '1.4em' }}>
        {layout === 'month'
          ? Array.from({ length: 7 }, (_, k) => (
              <span key={k} className="text-center">
                {INITIALS[(weekStart - 1 + k) % 7]}
              </span>
            ))
          : marks.map((m) => (
              <span key={m.col} className="whitespace-nowrap" style={{ gridColumn: `${m.col + 1} / span 4`, gridRow: 1 }}>
                {m.text}
              </span>
            ))}
      </div>
      <div ref={gridEl} aria-hidden className="grid" style={{ gridTemplateColumns: template, gap }}>
        {grid.cells.map((c) => {
          const d = days[c.i];
          const on = active === c.i;
          return (
            <span
              key={d.date}
              className={`grid place-items-center ${layout === 'month' ? 'text-footnote num' : ''}`}
              style={{
                gridColumn: c.col + 1,
                gridRow: c.row + 1,
                aspectRatio: '1',
                borderRadius: radius,
                background: d.level ? `color-mix(in oklab, var(--tint) ${HEAT_LEVELS[d.level] * 100}%, transparent)` : 'var(--color-surface-2)',
                // Dates stay readable on every step: ink on the pale ones, the canvas colour on the deep ones (light-on-dark flips with the scheme).
                color: d.level <= 2 ? 'var(--color-ink)' : d.level === 3 ? 'light-dark(var(--color-ink), var(--color-bg))' : 'var(--color-bg)',
                boxShadow: on ? '0 0 0 2px var(--color-surface), 0 0 0 4px var(--color-ink)' : undefined,
                transition: 'box-shadow 160ms var(--ease-out)',
              }}
            >
              {layout === 'month' ? Number(d.date.slice(8)) : null}
            </span>
          );
        })}
      </div>
      {/* Keyboard and VoiceOver reach the days through this slider, as for every other chart. */}
      <Scrub passive label={label} count={days.length} value={active} onChange={onActive} locate={(x, w) => Math.max(0, Math.min(days.length - 1, Math.floor((x / w) * days.length)))} valueText={valueText} />
    </div>
  );
}
