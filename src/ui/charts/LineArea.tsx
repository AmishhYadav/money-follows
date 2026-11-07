// Lines over time, optionally filled underneath: net worth, an account's balance, the running total
// of the month against its limit. The line draws in once (`m-line`); scrubbing moves a rule and a dot
// along the points of the first series. Geometry is d3-scale and d3-shape; the SVG is hand-built.

import { useMemo } from 'react';
import { area as d3area, curveMonotoneX, curveStepAfter, line as d3line } from 'd3-shape';
import { scaleLinear } from 'd3-scale';
import { useMoneyText } from '@/ui/Amount';
import { fillCategory, fillColor, gutterFor, nearest, paddedDomain, type Fill } from './geometry';
import { Scrub } from './Scrub';
import { captionHeight, useBox } from './useBox';

export interface LinePoint {
  /** Position on the x-axis: any increasing number (a day number, a timestamp). */
  t: number;
  y: number;
}
export interface LineSeries {
  id: string;
  fill: Fill;
  points: LinePoint[];
  /** Filled underneath at low strength. */
  area?: boolean;
  /** A projection, drawn dashed and without the draw-in. */
  dashed?: boolean;
}
export interface Rule {
  y: number;
  label: string;
}

export function LineArea({
  series,
  xTicks,
  domainX,
  domainY,
  height = 190,
  active,
  onActive,
  rules = [],
  label,
  valueText,
  zeroBased = false,
  step = false,
}: {
  series: LineSeries[];
  /** Labels along the bottom at these positions. */
  xTicks: Array<{ t: number; label: string }>;
  /** Defaults to the span of all points. */
  domainX?: [number, number];
  domainY?: [number, number];
  height?: number;
  /** Index into the first series' points. */
  active: number | null;
  onActive: (index: number | null) => void;
  /** Horizontal reference lines with a label (a budget limit). */
  rules?: Rule[];
  label: string;
  valueText: (index: number) => string;
  /** Start the y-axis at zero (running totals); otherwise it hugs the data (balances). */
  zeroBased?: boolean;
  /** Hold each value until the next point (a balance changes only when money moves). */
  step?: boolean;
}) {
  const [ref, { width, em }] = useBox<HTMLDivElement>();
  const money = useMoneyText();
  const axis = captionHeight(em);
  const plotH = Math.max(60, height - axis);
  const lead = series[0]?.points ?? [];

  const dx = useMemo<[number, number]>(() => {
    if (domainX) return domainX;
    const ts = series.flatMap((s) => s.points.map((p) => p.t));
    return ts.length ? [Math.min(...ts), Math.max(...ts)] : [0, 1];
  }, [series, domainX]);
  const dy = useMemo<[number, number]>(() => {
    if (domainY) return domainY;
    const ys = [...series.flatMap((s) => s.points.map((p) => p.y)), ...rules.map((r) => r.y)];
    const [lo, hi] = paddedDomain(ys, 0.1);
    return zeroBased ? [0, Math.max(hi, 1)] : [lo, hi];
  }, [series, rules, domainY, zeroBased]);

  const y = useMemo(() => scaleLinear().domain(dy).range([plotH - 2, 6]), [dy, plotH]);
  // Two or three round values inside the domain, never on the baseline; their labels set the left gutter.
  const yTicks = useMemo(() => y.ticks(3).filter((v) => y(v) < plotH - 14 && y(v) > 14), [y, plotH]);
  const tickText = yTicks.map((v) => money(Math.round(v), { compact: true }));
  const gutter = gutterFor(tickText, em);
  const x = useMemo(() => scaleLinear().domain(dx).range([gutter, Math.max(gutter + 1, width)]), [dx, width, gutter]);
  const paths = useMemo(() => {
    const curve = step ? curveStepAfter : curveMonotoneX;
    const line = d3line<LinePoint>().x((p) => x(p.t)).y((p) => y(p.y)).curve(curve);
    const fill = d3area<LinePoint>().x((p) => x(p.t)).y0(plotH).y1((p) => y(p.y)).curve(curve);
    return series.map((s) => ({ s, d: line(s.points) ?? '', a: s.area ? (fill(s.points) ?? '') : '' }));
  }, [series, x, y, plotH, step]);
  const leadXs = useMemo(() => lead.map((p) => x(p.t)), [lead, x]);

  const zeroInside = dy[0] < 0 && dy[1] > 0;
  const act = active !== null ? lead[active] : undefined;

  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 ? (
        <>
          <svg width={width} height={height} className="block overflow-visible" aria-hidden>
            <line x1={gutter} x2={width} y1={plotH} y2={plotH} className="stroke-line-strong" strokeWidth={1} />
            {yTicks.map((v, i) => (
              <g key={v}>
                <line x1={gutter} x2={width} y1={y(v)} y2={y(v)} className="stroke-line" strokeWidth={1} />
                <text x={0} y={y(v)} dominantBaseline="central" className="fill-ink-2 text-caption num">
                  {tickText[i]}
                </text>
              </g>
            ))}
            {zeroInside ? <line x1={gutter} x2={width} y1={y(0)} y2={y(0)} className="stroke-line" strokeWidth={1} /> : null}
            {rules.map((r) => (
              <g key={r.label}>
                <line x1={gutter} x2={width} y1={y(r.y)} y2={y(r.y)} className="stroke-ink-2" strokeWidth={1} strokeDasharray="4 4" />
                <text x={width} y={y(r.y) - 4} textAnchor="end" className="fill-ink text-caption num" paintOrder="stroke" stroke="var(--color-surface)" strokeWidth={3}>
                  {r.label}
                </text>
              </g>
            ))}
            {paths.map(({ s, d, a }) => (
              <g key={s.id} data-c={fillCategory(s.fill)}>
                {a ? <path d={a} fill={fillColor(s.fill)} fillOpacity={0.12} className="fade-in" /> : null}
                <path
                  d={d}
                  fill="none"
                  stroke={fillColor(s.fill)}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={s.dashed ? '5 5' : undefined}
                  pathLength={s.dashed ? undefined : 1}
                  className={s.dashed ? 'fade-in' : 'm-line'}
                />
              </g>
            ))}
            {act ? (
              <g>
                <line x1={x(act.t)} x2={x(act.t)} y1={0} y2={plotH} className="stroke-ink-3" strokeWidth={1} />
                {paths.map(({ s }) => {
                  const p = s === series[0] ? act : s.points.find((q) => q.t === act.t);
                  return p ? <circle key={s.id} data-c={fillCategory(s.fill)} cx={x(p.t)} cy={y(p.y)} r={4.5} fill={fillColor(s.fill)} className="stroke-surface" strokeWidth={2} /> : null;
                })}
              </g>
            ) : null}
            {xTicks.map((tk, i) => {
              const px = x(tk.t);
              const anchor = i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle';
              return (
                <text key={tk.t} x={px} y={plotH + axis - 6} textAnchor={anchor} className="fill-ink-2 text-caption">
                  {tk.label}
                </text>
              );
            })}
          </svg>
          <Scrub label={label} count={lead.length} value={active} onChange={onActive} locate={(px) => nearest(leadXs, px)} valueText={valueText} />
        </>
      ) : null}
    </div>
  );
}
