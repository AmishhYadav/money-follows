// Chart geometry that doesn't need a DOM: scales, ticks, donut segments, grid layout and the pointer
// maths behind scrubbing. Kept apart from the components so it can be tested on its own.

import { weekdayOf } from '@core/dates.ts';
import type { ColorName, LocalDate, Weekday } from '@core/types.ts';

/**
 * What a mark is filled with: a category colour, income green, the brand tint at full or lower strength
 * (`--tint`, the scheme's data-ink: it lightens in dark mode so a mark never sinks into the canvas), or neutral.
 */
export type Fill = ColorName | 'income' | 'tint' | 'tint-2' | 'tint-3' | 'tint-4' | 'ink-3';

const TINT_MIX: Record<'tint-2' | 'tint-3' | 'tint-4', number> = { 'tint-2': 70, 'tint-3': 48, 'tint-4': 30 };

/** The CSS colour of a fill. A category colour is read from `--c`, so wrap the mark in `data-c`. */
export function fillColor(fill: Fill): string {
  if (fill === 'income') return 'var(--color-income)';
  if (fill === 'tint') return 'var(--tint)';
  if (fill === 'ink-3') return 'var(--color-ink-3)';
  if (fill === 'tint-2' || fill === 'tint-3' || fill === 'tint-4') return `color-mix(in oklab, var(--tint) ${TINT_MIX[fill]}%, transparent)`;
  return 'var(--c)';
}

/** `data-c` for a fill, when it is a category colour. */
export const fillCategory = (fill: Fill): ColorName | undefined =>
  fill === 'income' || fill === 'tint' || fill === 'ink-3' || fill.startsWith('tint-') ? undefined : (fill as ColorName);

/** Tint steps for series that aren't categories, strongest first. */
export const TINT_STEPS: Fill[] = ['tint', 'tint-2', 'tint-3', 'tint-4'];

// ─── scales ─────────────────────────────────────────────────────────────────

/** The smallest round number (1, 2, 2.5, 5 or 10 times a power of ten) at or above `max`. */
export function niceCeil(max: number): number {
  if (!(max > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  const f = max / pow;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * pow;
}

/** Gridline values from 0 up to a round maximum: `niceTicks(8_300, 2)` is [0, 5000, 10000]. */
export function niceTicks(max: number, parts = 2): number[] {
  const top = niceCeil(max);
  const out: number[] = [];
  for (let i = 0; i <= parts; i++) out.push((top * i) / parts);
  return out;
}

/** A domain [lo, hi] around the data with a little air, for lines that don't start at zero. */
export function paddedDomain(values: number[], pad = 0.12): [number, number] {
  if (!values.length) return [0, 1];
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (lo === hi) {
    const d = Math.abs(lo) * 0.1 || 1;
    return [lo - d, hi + d];
  }
  const span = hi - lo;
  lo -= span * pad;
  hi += span * pad;
  return [lo, hi];
}

/** Linear map from [d0, d1] to [r0, r1], clamped. */
export function linear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0 || 1;
  return (v) => {
    const t = Math.max(0, Math.min(1, (v - d0) / span));
    return r0 + (r1 - r0) * t;
  };
}

// ─── bands and pointer maths ────────────────────────────────────────────────

export interface Band {
  x: number;
  w: number;
  /** Centre of the whole slot (bar plus its padding). */
  cx: number;
}

/** `n` equal slots across `width`, each holding a bar `fill` (0–1) of the slot wide, centred. */
export function bands(n: number, width: number, fill = 0.62): Band[] {
  if (n <= 0 || width <= 0) return [];
  const slot = width / n;
  const w = slot * fill;
  return Array.from({ length: n }, (_, i) => ({ x: i * slot + (slot - w) / 2, w, cx: i * slot + slot / 2 }));
}

/** The slot a pointer at `x` (relative to the plot's left edge) falls in. */
export function slotAt(x: number, width: number, n: number): number {
  if (n <= 0 || width <= 0) return 0;
  return Math.max(0, Math.min(n - 1, Math.floor((x / width) * n)));
}

/** The nearest of `n` evenly spaced points (first at the left edge, last at the right). */
export function pointAt(x: number, width: number, n: number): number {
  if (n <= 1 || width <= 0) return 0;
  return Math.max(0, Math.min(n - 1, Math.round((x / width) * (n - 1))));
}

/** Index of the point in sorted `xs` nearest to `x` (binary search). */
export function nearest(xs: number[], x: number): number {
  if (!xs.length) return 0;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid;
    else hi = mid;
  }
  return Math.abs(xs[lo] - x) <= Math.abs(xs[hi] - x) ? lo : hi;
}

/** Which labels to draw on an axis so they never touch: every k-th, always ending on the last. */
export function labelIndexes(n: number, width: number, labelWidth: number): number[] {
  if (n <= 0) return [];
  const fit = Math.max(1, Math.floor(width / Math.max(1, labelWidth)));
  const every = Math.max(1, Math.ceil(n / fit));
  const out: number[] = [];
  for (let i = n - 1; i >= 0; i -= every) out.unshift(i);
  return out;
}

// ─── donut ──────────────────────────────────────────────────────────────────

export interface Segment {
  /** Distance along the ring where the slice starts. */
  start: number;
  /** Length of its mark (the slice minus the gap). */
  len: number;
}

/** Slices as stroke segments of a ring of `circumference`, each trimmed by `gap` so neighbours don't touch. */
export function donutSegments(values: number[], circumference: number, gap = 2): Segment[] {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  if (total <= 0) return values.map(() => ({ start: 0, len: 0 }));
  const live = values.filter((v) => v > 0).length;
  // A single slice is a full ring: no gap to leave.
  const g = live > 1 ? gap : 0;
  let at = 0;
  return values.map((v) => {
    const span = (Math.max(0, v) / total) * circumference;
    const seg = { start: at + g / 2, len: Math.max(0, span - g) };
    at += span;
    return seg;
  });
}

/** Fraction of a full turn clockwise from twelve o'clock for a pointer offset (dx, dy) from the centre. */
export function turnAt(dx: number, dy: number): number {
  const a = Math.atan2(dx, -dy) / (2 * Math.PI);
  return a < 0 ? a + 1 : a;
}

/** The slice a turn fraction falls in. */
export function sliceAt(turn: number, values: number[]): number {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  if (total <= 0) return 0;
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += Math.max(0, values[i]) / total;
    if (turn < acc) return i;
  }
  return values.length - 1;
}

// ─── calendar grid ──────────────────────────────────────────────────────────

export interface GridCell {
  /** Index into the days array. */
  i: number;
  col: number;
  row: number;
}

/**
 * Places consecutive days on a calendar. `month`: a column per weekday and a row per week (a
 * month). `weeks`: a column per week and a row per weekday (a long window, like a year of commits).
 */
export function calendarGrid(dates: LocalDate[], weekStart: Weekday, layout: 'month' | 'weeks'): { cells: GridCell[]; cols: number; rows: number } {
  if (!dates.length) return { cells: [], cols: 0, rows: 0 };
  const offset = (d: LocalDate) => (weekdayOf(d) - weekStart + 7) % 7;
  const lead = offset(dates[0]);
  const cells: GridCell[] = dates.map((d, i) => {
    const week = Math.floor((lead + i) / 7);
    const day = offset(d);
    return layout === 'month' ? { i, col: day, row: week } : { i, col: week, row: day };
  });
  const weeks = Math.floor((lead + dates.length - 1) / 7) + 1;
  return layout === 'month' ? { cells, cols: 7, rows: weeks } : { cells, cols: weeks, rows: 7 };
}

/** Opacity steps for heatmap levels 0–4. */
export const HEAT_LEVELS = [0, 0.2, 0.42, 0.68, 1] as const;

/** Width the value labels down the left edge need: the longest label's characters at caption size, plus air. */
export function gutterFor(labels: string[], em: number): number {
  const chars = Math.max(0, ...labels.map((l) => l.length));
  return Math.ceil(chars * em * 0.706 * 0.6) + 8;
}
