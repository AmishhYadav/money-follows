// A value over time with a range switch, scrubbing, a readout and a table: the shape shared by the
// account balance and the net worth charts. Takes plain dates and amounts.

import { useMemo, useState } from 'react';
import { roundToUnit } from '@core/budget.ts';
import { diffDays, toUtc } from '@core/dates.ts';
import { fmtDateShort, fmtDayMonth } from '@core/format.ts';
import type { LocalDate, Minor } from '@core/types.ts';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Segmented } from '@/ui/Controls';
import { ChartFrame } from './ChartFrame';
import { LineArea } from './LineArea';
import { tableFrom } from './table';

export interface TimePoint {
  date: LocalDate;
  value: Minor;
}

const RANGES = [
  { id: '1m', label: '1M', days: 31 },
  { id: '3m', label: '3M', days: 92 },
  { id: '6m', label: '6M', days: 183 },
  { id: '1y', label: '1Y', days: 366 },
  { id: 'all', label: 'All', days: Infinity },
] as const;
type RangeId = (typeof RANGES)[number]['id'];

const day = (d: LocalDate) => toUtc(d) / 86_400_000;

export function TimeChart({
  points,
  name,
  today,
  step = false,
  height = 190,
}: {
  points: TimePoint[];
  /** "Net worth", "HDFC Savings balance": used in sentences and labels. */
  name: string;
  today: LocalDate;
  step?: boolean;
  height?: number;
}) {
  const money = useMoneyText();
  const span = points.length > 1 ? Math.abs(diffDays(points[0].date, points[points.length - 1].date)) : 0;
  // A range is offered only when it is narrower than the data; "All" is always there.
  const options = useMemo(() => RANGES.filter((r) => r.id === 'all' || r.days < span), [span]);
  const [range, setRange] = useState<RangeId>(span > 190 ? '6m' : 'all');
  const chosen = options.some((o) => o.id === range) ? range : 'all';
  const shown = useMemo(() => {
    const days = RANGES.find((r) => r.id === chosen)?.days ?? Infinity;
    if (!Number.isFinite(days) || !points.length) return points;
    const last = points[points.length - 1].date;
    const from = new Date(toUtc(last) - days * 86_400_000).toISOString().slice(0, 10);
    // Keep the point before the window so the line enters from the left edge with the right value.
    let start = points.findIndex((p) => p.date >= from);
    if (start > 0) start -= 1;
    return points.slice(Math.max(0, start));
  }, [points, chosen]);

  // A held balance runs on to today.
  const drawn = useMemo(() => {
    const last = shown[shown.length - 1];
    return step && last && last.date < today ? [...shown, { date: today, value: last.value }] : shown;
  }, [shown, step, today]);

  const [active, setActive] = useState<number | null>(null);
  const idx = active !== null && active < drawn.length ? active : null;

  const series = useMemo(() => [{ id: 'v', fill: 'tint' as const, area: true, points: drawn.map((p) => ({ t: day(p.date), y: p.value })) }], [drawn]);
  const xTicks = useMemo(() => {
    const ticks = [0, 0.5, 1].map((f) => drawn[Math.round((drawn.length - 1) * f)]);
    return ticks.filter((p, i, a) => a.findIndex((q) => q.date === p.date) === i).map((p) => ({ t: day(p.date), label: fmtDayMonth(p.date) }));
  }, [drawn]);
  const table = useMemo(
    () => tableFrom(
      `${name} over time`,
      [
        { label: 'Day', value: (p: TimePoint) => fmtDateShort(p.date) },
        { label: 'Amount', value: (p: TimePoint) => money(p.value) },
      ],
      [...drawn].reverse().filter((p, i, a) => i === 0 || p.date !== a[i - 1].date),
    ),
    [name, money, drawn],
  );

  if (points.length < 2) {
    return (
      <p className="py-2 text-subhead text-ink-2">
        {points.length === 1 ? '1 day of history so far.' : 'No history yet.'} The chart appears once there are two days.
      </p>
    );
  }

  const first = drawn[0];
  const last = drawn[drawn.length - 1];
  const change = last.value - first.value;
  const shownPoint = idx !== null ? drawn[idx] : last;
  const summary = `${name} is ${money(last.value)}, ${change === 0 ? 'the same as' : `${change > 0 ? 'up' : 'down'} ${money(Math.abs(change))} since`} ${fmtDayMonth(first.date)}.`;
  return (
    <div>
      <div className="mb-3 flex justify-end">
        {options.length > 1 ? (
          <div className="w-[min(100%,260px)]">
            <Segmented size="sm" label={`${name} range`} value={chosen} onChange={setRange} options={options.map((o) => ({ value: o.id, label: o.label }))} />
          </div>
        ) : null}
      </div>
      <ChartFrame
        summary={summary}
        table={table}
        readout={
          <div>
            <p className="text-subhead text-ink-2">{idx !== null ? fmtDateShort(shownPoint.date) : name}</p>
            <Amount value={roundToUnit(shownPoint.value)} fraction="never" size="large" kind="neutral" context={name} />
            {idx === null ? (
              <p className="text-footnote text-ink-2">
                {change === 0 ? 'No change' : <>{change > 0 ? 'Up ' : 'Down '}<Amount value={roundToUnit(Math.abs(change))} fraction="never" size="inherit" tone={false} /></>} since {fmtDayMonth(first.date)}
              </p>
            ) : null}
          </div>
        }
      >
        <LineArea
          series={series}
          xTicks={xTicks}
          active={idx}
          onActive={setActive}
          label={`${name} over time`}
          valueText={(i) => `${fmtDateShort(drawn[i].date)}, ${money(drawn[i].value)}`}
          step={step}
          height={height}
        />
      </ChartFrame>
    </div>
  );
}
