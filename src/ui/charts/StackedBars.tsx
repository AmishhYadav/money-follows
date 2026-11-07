// Stacked bars for spending by category over time. Each bar is one group that grows up from the
// baseline when it first appears; the biggest category sits at the bottom, everything beyond the
// legend is one muted segment on top.

import { useMoneyText } from '@/ui/Amount';
import { bands, fillCategory, fillColor, gutterFor, labelIndexes, niceTicks, slotAt, type Fill } from './geometry';
import { Scrub } from './Scrub';
import { captionHeight, useBox } from './useBox';

export interface StackSegment {
  id: string;
  amount: number;
  fill: Fill;
}
export interface StackSlot {
  key: string;
  label: string;
  segments: StackSegment[];
}

const SEAM = 1.5;
/** Room above the top gridline, so its label never touches the readout. */
const TOP = 8;

export function StackedBars({
  slots,
  height = 200,
  active,
  onActive,
  average,
  label,
  valueText,
}: {
  slots: StackSlot[];
  height?: number;
  active: number | null;
  onActive: (index: number | null) => void;
  /** A dashed line with its label (the average month). */
  average?: { value: number; label: string };
  label: string;
  valueText: (index: number) => string;
}) {
  const [ref, { width, em }] = useBox<HTMLDivElement>();
  const money = useMoneyText();
  const axis = captionHeight(em);
  const plotH = Math.max(60, height - axis - TOP);
  const totals = slots.map((s) => s.segments.reduce((a, x) => a + x.amount, 0));
  const peak = Math.max(0, ...totals, average?.value ?? 0);
  const ticks = niceTicks(peak, 2);
  const top = ticks[ticks.length - 1] || 1;
  const tickText = ticks.slice(1).map((t) => money(Math.round(t), { compact: true }));
  const gutter = gutterFor(tickText, em);
  const inner = Math.max(1, width - gutter);
  const slotBands = bands(slots.length, inner, slots.length > 8 ? 0.64 : 0.56).map((b) => ({ ...b, x: b.x + gutter, cx: b.cx + gutter }));
  const labelled = new Set(labelIndexes(slots.length, inner, 30 * (em / 16) + 8));
  const yOf = (v: number) => plotH - (v / top) * plotH;

  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 ? (
        <>
          <svg width={width} height={height} className="block overflow-visible" aria-hidden>
            <g transform={`translate(0 ${TOP})`}>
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
              let base = plotH;
              return (
                <g
                  key={slot.key}
                  className="m-bar"
                  style={{ '--i': i, transformBox: 'fill-box', transformOrigin: '50% 100%', opacity: dim ? 0.5 : 1, transition: 'opacity 180ms var(--ease-out)' } as React.CSSProperties}
                >
                  {slot.segments.map((seg) => {
                    const h = (Math.max(0, seg.amount) / top) * plotH;
                    if (h <= 0) return null;
                    const y = base - h;
                    base = y;
                    // A thin surface-coloured seam separates segments without a stroke on the bar's edge.
                    return (
                      <g key={seg.id} data-c={fillCategory(seg.fill)}>
                        <rect x={b.x} y={y} width={b.w} height={h} fill={fillColor(seg.fill)} className="[@media(prefers-contrast:more)]:stroke-ink" />
                        {h > SEAM * 2 ? <line x1={b.x} x2={b.x + b.w} y1={y} y2={y} className="stroke-surface" strokeWidth={SEAM} /> : null}
                      </g>
                    );
                  })}
                </g>
              );
            })}
            {average && average.value > 0 ? (
              <g>
                <line x1={gutter} x2={width} y1={yOf(average.value)} y2={yOf(average.value)} className="stroke-ink" strokeOpacity={0.7} strokeWidth={1} strokeDasharray="4 4" />
                <text x={width} y={yOf(average.value) - 4} textAnchor="end" className="fill-ink text-caption num" paintOrder="stroke" strokeWidth={3} stroke="var(--color-surface)">
                  {average.label}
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
          <Scrub label={label} count={slots.length} value={active} onChange={onActive} locate={(x, w) => slotAt(x - gutter, w - gutter, slots.length)} valueText={valueText} />
        </>
      ) : null}
    </div>
  );
}
