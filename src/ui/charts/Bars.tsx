// Bars: one bar per slot, or a pair per slot (income beside spending). Bars grow up from the
// baseline the first time they show (`m-bar`, 20ms apart) and follow the data with a transform, so a
// new period slides the bars to their new height instead of redrawing them. Scrub moves a highlight;
// the figure for the scrubbed slot is shown by the caller above the chart.

import type { CSSProperties } from 'react';
import { useMoneyText } from '@/ui/Amount';
import { bands, fillCategory, fillColor, gutterFor, labelIndexes, niceTicks, slotAt, type Fill } from './geometry';
import { Scrub } from './Scrub';
import { captionHeight, useBox } from './useBox';

export interface BarSeries {
  id: string;
  fill: Fill;
}
export interface BarSlot {
  key: string;
  /** Axis label. */
  label: string;
  /** One value per series, minor units (never negative). */
  values: number[];
}

const MARK =
  'stroke-transparent [@media(prefers-contrast:more)]:stroke-ink [@media(prefers-contrast:more)]:stroke-1';

/** Room above the top gridline, so its label never touches the readout. */
const TOP = 8;

export function Bars({
  series,
  slots,
  height = 176,
  active,
  onActive,
  reference,
  label,
  valueText,
  labelWidth = 30,
}: {
  series: BarSeries[];
  slots: BarSlot[];
  height?: number;
  active: number | null;
  onActive: (index: number | null) => void;
  /** A dashed rule, like an average. */
  reference?: { value: number; label: string };
  /** Names the scrubber for VoiceOver. */
  label: string;
  valueText: (index: number) => string;
  /** Room one axis label needs, in px at the default text size. */
  labelWidth?: number;
}) {
  const [ref, { width, em }] = useBox<HTMLDivElement>();
  const money = useMoneyText();
  const axis = captionHeight(em);
  const plotH = Math.max(40, height - axis - TOP);
  const peak = Math.max(0, ...slots.flatMap((s) => s.values), reference?.value ?? 0);
  const ticks = niceTicks(peak, 2);
  const top = ticks[ticks.length - 1] || 1;
  const tickText = ticks.slice(1).map((t) => money(Math.round(t), { compact: true }));
  const gutter = gutterFor(tickText, em);
  const inner = Math.max(1, width - gutter);
  const slotBands = bands(slots.length, inner, series.length > 1 ? 0.78 : 0.62).map((b) => ({ ...b, x: b.x + gutter, cx: b.cx + gutter }));
  const gap = series.length > 1 ? 2 : 0;
  const barW = (b: { w: number }) => (b.w - gap * Math.max(0, series.length - 1)) / (series.length || 1);
  const labelled = new Set(labelIndexes(slots.length, inner, labelWidth * (em / 16) + 8));
  const yOf = (v: number) => plotH - (v / top) * plotH;

  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 ? (
        <>
          <svg width={width} height={height} className="block overflow-visible" aria-hidden>
            <g transform={`translate(0 ${TOP})`}>
            {/* Gridlines carry their value above the line at the left, so the plot needs no gutter. */}
            {ticks.slice(1).map((t, i) => (
              <g key={t}>
                <line x1={gutter} x2={width} y1={yOf(t)} y2={yOf(t)} className="stroke-line" strokeWidth={1} />
                <text x={0} y={yOf(t)} dominantBaseline="central" className="fill-ink-2 text-caption num">
                  {tickText[i]}
                </text>
              </g>
            ))}
            <line x1={gutter} x2={width} y1={plotH} y2={plotH} className="stroke-line-strong" strokeWidth={1} />
            {slots.map((slot, i) => {
              const b = slotBands[i];
              if (!b) return null;
              const dim = active !== null && active !== i;
              return (
                <g key={slot.key} style={{ opacity: dim ? 0.5 : 1, transition: 'opacity 180ms var(--ease-out)' }}>
                  {series.map((s, k) => {
                    const v = slot.values[k] ?? 0;
                    const f = top > 0 ? Math.min(1, v / top) : 0;
                    const style: CSSProperties = {
                      '--i': i,
                      transformBox: 'fill-box',
                      transformOrigin: '50% 100%',
                      transform: `scaleY(${f})`,
                      transition: 'transform 600ms var(--ease-out-expo)',
                    } as CSSProperties;
                    return (
                      <g key={s.id} data-c={fillCategory(s.fill)}>
                        <rect
                          className={`m-bar ${MARK}`}
                          x={b.x + k * (barW(b) + gap)}
                          y={0}
                          width={Math.max(1, barW(b))}
                          height={plotH}
                          rx={Math.min(4, barW(b) / 2)}
                          fill={fillColor(s.fill)}
                          style={style}
                        />
                      </g>
                    );
                  })}
                </g>
              );
            })}
            {reference && reference.value > 0 ? (
              <g>
                <line x1={gutter} x2={width} y1={yOf(reference.value)} y2={yOf(reference.value)} className="stroke-ink-2" strokeWidth={1} strokeDasharray="4 4" />
                <text x={width} y={yOf(reference.value) - 4} textAnchor="end" className="fill-ink text-caption num">
                  {reference.label}
                </text>
              </g>
            ) : null}
            {slots.map((slot, i) =>
              labelled.has(i) && slotBands[i] ? (
                <text key={slot.key} x={slotBands[i].cx} y={plotH + axis - 6} textAnchor="middle" className={`text-caption ${active === i ? 'fill-ink font-semibold' : 'fill-ink-2'}`}>
                  {slot.label}
                </text>
              ) : null,
            )}
            </g>
          </svg>
          <Scrub
            label={label}
            count={slots.length}
            value={active}
            onChange={onActive}
            locate={(x, w) => slotAt(x - gutter, w - gutter, slots.length)}
            valueText={valueText}
          />
        </>
      ) : null}
    </div>
  );
}
