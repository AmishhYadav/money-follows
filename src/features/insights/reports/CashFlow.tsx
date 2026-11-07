// Money in beside money out, month by month, and what was kept. Income is green with the bars in the
// tint for spending; the figures for the month you point at sit above the chart and below it.

import { useMemo, useState } from 'react';
import { fmtMonthKey, plural } from '@core/format.ts';
import { monthlySeries } from '@core/reports.ts';
import { useMonthStart, useToday } from '@/data/hooks';
import { Whole } from '@/features/budgets/parts';
import { useMoneyText } from '@/ui/Amount';
import { Segmented } from '@/ui/Controls';
import { Bars, ChartFrame, ChartLegend, tableFrom } from '@/ui/charts';
import { useReportBooks } from '../data';
import { Fact, Thin } from '../parts';

type Count = '6' | '12';

export function CashFlowReport() {
  const [count, setCount] = useState<Count>('6');
  const [active, setActive] = useState<number | null>(null);
  const books = useReportBooks();
  const today = useToday();
  const startDay = useMonthStart();
  const money = useMoneyText();
  const thisYear = Number(today.slice(0, 4));
  const s = useMemo(() => monthlySeries(books, today, startDay, Number(count)), [books, today, startDay, count]);
  const last = s.points.length - 1;
  const idx = active !== null && active < s.points.length ? active : null;
  const p = s.points[idx ?? last];
  const rate = p.income > 0 ? p.net / p.income : null;
  const moved = s.points.filter((x) => x.income > 0 || x.spent > 0).length;

  const monthLabel = (i: number) => `${fmtMonthKey(s.points[i].month, thisYear)}${s.points[i].partial ? ' so far' : ''}`;
  const sentence = (i: number) => {
    const x = s.points[i];
    return `${monthLabel(i)}: ${money(x.income)} in, ${money(x.spent)} out, ${x.net >= 0 ? `${money(x.net)} kept` : `${money(-x.net)} more out than in`}.`;
  };

  return (
    <section className="hero p-5" aria-label="Cash flow">
      <div className="mb-4">
        <Segmented label="Months shown" value={count} onChange={(v) => { setCount(v); setActive(null); }} options={[{ value: '6', label: '6 months' }, { value: '12', label: '12 months' }]} />
      </div>
      {moved < 1 ? (
        <Thin>No money has moved yet. {plural(moved, 'month')} with activity.</Thin>
      ) : (
        <>
          <ChartFrame
            summary={`${sentence(last)} ${s.summary}`}
            table={tableFrom(
              'Cash flow by month',
              [
                { label: 'Month', value: (x: (typeof s.points)[number]) => fmtMonthKey(x.month, thisYear) + (x.partial ? ' (so far)' : '') },
                { label: 'In', value: (x) => money(x.income) },
                { label: 'Out', value: (x) => money(x.spent) },
                { label: 'Kept', value: (x) => money(x.net) },
              ],
              s.points,
            )}
            readout={
              <div>
                <p className="text-subhead text-ink-2">{monthLabel(idx ?? last)}</p>
                <Whole value={Math.abs(p.net)} size="large" kind="neutral" context={p.net >= 0 ? 'kept' : 'more out than in'} />
                <p className="text-footnote text-ink-2">
                  {p.net >= 0 ? 'kept' : 'more out than in'}
                  {rate !== null && p.net >= 0 ? `, ${Math.round(rate * 100)}% of money in` : ''}
                </p>
              </div>
            }
          >
            <Bars
              series={[
                { id: 'in', fill: 'income' },
                { id: 'out', fill: 'ink-3' },
              ]}
              slots={s.points.map((x) => ({ key: x.start, label: fmtMonthKey(x.month, thisYear, true), values: [x.income, Math.max(0, x.spent)] }))}
              active={idx}
              onActive={setActive}
              label="Cash flow by month"
              valueText={sentence}
            />
          </ChartFrame>
          <ChartLegend items={[{ id: 'in', name: 'Money in', fill: 'income' }, { id: 'out', name: 'Money out', fill: 'ink-3' }]} />
          <div className="mt-5 grid grid-cols-3 gap-3 border-t-[0.5px] border-hairline pt-4">
            <Fact label="Money in">
              <Whole value={p.income} kind="income" />
            </Fact>
            <Fact label="Money out">
              <Whole value={p.spent} kind="expense" />
            </Fact>
            <Fact label="Kept">{rate === null ? <span className="text-ink-2">No income</span> : <span className="num font-medium">{Math.round(rate * 100)}%</span>}</Fact>
          </div>
        </>
      )}
    </section>
  );
}
