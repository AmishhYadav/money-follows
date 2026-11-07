// Spending by month, stacked by category, with the average month as a dashed line. The running
// month is drawn like the others but counted out of the average until it is over.

import { useMemo, useState } from 'react';
import { fmtMonthKey, plural } from '@core/format.ts';
import { monthlySeries, OTHER } from '@core/reports.ts';
import { useMonthStart, useToday } from '@/data/hooks';
import { Whole } from '@/features/budgets/parts';
import { useMoneyText } from '@/ui/Amount';
import { Segmented } from '@/ui/Controls';
import { ChartFrame, ChartLegend, StackedBars, tableFrom } from '@/ui/charts';
import { useReportBooks } from '../data';
import { Thin } from '../parts';

type Count = '6' | '12';

export function TrendReport() {
  const [count, setCount] = useState<Count>('6');
  const [active, setActive] = useState<number | null>(null);
  const books = useReportBooks();
  const today = useToday();
  const startDay = useMonthStart();
  const money = useMoneyText();
  const thisYear = Number(today.slice(0, 4));
  const s = useMemo(() => monthlySeries(books, today, startDay, Number(count)), [books, today, startDay, count]);
  const idx = active !== null && active < s.points.length ? active : null;
  const point = idx !== null ? s.points[idx] : null;
  const nameOf = (id: string) => (id === OTHER ? 'Everything else' : (s.legend.find((l) => l.id === id)?.name ?? 'Uncategorised'));

  const month = (m: string) => fmtMonthKey(m, thisYear, true);
  const top = point ? [...point.stack].sort((a, b) => b.amount - a.amount)[0] : null;
  const label = (i: number) => `${fmtMonthKey(s.points[i].month, thisYear)}${s.points[i].partial ? ' so far' : ''}, ${money(s.points[i].spent)}`;

  return (
    <section className="hero p-5" aria-label="Monthly trend">
      <div className="mb-4">
        <Segmented label="Months shown" value={count} onChange={(v) => { setCount(v); setActive(null); }} options={[{ value: '6', label: '6 months' }, { value: '12', label: '12 months' }]} />
      </div>
      {s.withData < 2 ? (
        <Thin>Needs two months of spending to show a trend. {plural(s.withData, 'month')} so far.</Thin>
      ) : (
        <ChartFrame
          summary={s.summary}
          table={tableFrom(
            'Spending by month',
            [
              { label: 'Month', value: (p: (typeof s.points)[number]) => `${fmtMonthKey(p.month, thisYear)}${p.partial ? ' (so far)' : ''}` },
              { label: 'Spent', value: (p) => money(p.spent) },
              { label: 'Money in', value: (p) => money(p.income) },
            ],
            s.points,
          )}
          readout={
            point ? (
              <div>
                <p className="text-subhead text-ink-2">
                  {fmtMonthKey(point.month, thisYear)}
                  {point.partial ? ' so far' : ''}
                </p>
                <Whole value={point.spent} size="large" kind="neutral" context={`spent in ${fmtMonthKey(point.month, thisYear)}`} />
                {top && top.amount > 0 ? <p className="text-footnote text-ink-2">Most on {nameOf(top.id)}</p> : null}
              </div>
            ) : (
              <div>
                <p className="text-subhead text-ink-2">Average month</p>
                <Whole value={s.average} size="large" kind="neutral" context="average month" />
                <p className="text-footnote text-ink-2">over {plural(s.averageOver, 'month')}</p>
              </div>
            )
          }
        >
          <StackedBars
            slots={s.points.map((p) => ({
              key: p.start,
              label: month(p.month),
              segments: p.stack.map((seg) => ({ id: seg.id, amount: seg.amount, fill: seg.id === OTHER ? 'gray' : (s.legend.find((l) => l.id === seg.id)?.color ?? 'gray') })),
            }))}
            average={s.average > 0 ? { value: s.average, label: 'Average' } : undefined}
            active={idx}
            onActive={setActive}
            label="Spending by month"
            valueText={label}
          />
        </ChartFrame>
      )}
      {s.withData >= 2 ? <ChartLegend items={[...s.legend.map((l) => ({ id: l.id, name: l.name, fill: l.color })), { id: OTHER, name: 'Everything else', fill: 'gray' as const }]} /> : null}
    </section>
  );
}
