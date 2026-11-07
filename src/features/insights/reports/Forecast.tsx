// Where the month ends at your pace. The line is the running total so far; the dashed stretch is the
// projection (everyday spending at today's rate, plus the bills still due). It waits for about five
// days of data rather than guess, and says so.

import { useMemo, useState } from 'react';
import { diffDays, toUtc } from '@core/dates.ts';
import { fmtDayMonth, fmtDateShort, plural } from '@core/format.ts';
import { forecastReport } from '@core/reports.ts';
import { useToday } from '@/data/hooks';
import { useBudgetSet, useReserved } from '@/features/budgets/select';
import { Whole } from '@/features/budgets/parts';
import { useMoneyText } from '@/ui/Amount';
import { ChartFrame, LineArea, tableFrom } from '@/ui/charts';
import { useReportBooks, useReportPeriod } from '../data';
import { Fact, PeriodBar, Thin } from '../parts';

const day = (d: string) => toUtc(d) / 86_400_000;

export function ForecastReport() {
  const [offset, setOffset] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const books = useReportBooks();
  const money = useMoneyText();
  const today = useToday();
  const period = useReportPeriod(offset);
  const set = useBudgetSet(period);
  const reserved = useReserved(period);
  const limit = set.overall?.available ?? null;
  const f = useMemo(() => forecastReport(books, period, today, { limit, reserved }), [books, period, today, limit, reserved]);
  const current = today >= period.start && today <= period.end;
  const idx = active !== null && active < f.actual.length ? active : null;
  const at = idx !== null ? f.actual[idx] : null;
  const days = diffDays(period.start, period.end) + 1;

  return (
    <section className="hero p-5" aria-label="Month-end forecast">
      <PeriodBar period={period} offset={offset} onChange={(n) => { setOffset(Math.min(0, n)); setActive(null); }} />
      {f.actual.length < 2 || f.spent <= 0 ? (
        <Thin>Nothing to chart yet. {plural(f.actual.length, 'day')} of this month so far.</Thin>
      ) : current && !f.forecast.reliable ? (
        <Thin>A forecast needs about five days of spending. This month has {plural(f.actual.length, 'day')} of {days}, {money(f.spent)} spent so far.</Thin>
      ) : (
        <>
          <ChartFrame
            summary={f.summary}
            table={tableFrom(
              'Running total by day',
              [
                { label: 'Day', value: (p: (typeof f.actual)[number]) => fmtDateShort(p.date) },
                { label: 'Spent so far', value: (p) => money(p.cumulative) },
              ],
              [...f.actual].reverse(),
            )}
            readout={
              at ? (
                <div>
                  <p className="text-subhead text-ink-2">By {fmtDateShort(at.date)}</p>
                  <Whole value={at.cumulative} size="large" kind="neutral" context="spent so far" />
                </div>
              ) : (
                <div>
                  <p className="text-subhead text-ink-2">{current ? 'Spent so far' : 'Spent'}</p>
                  <Whole value={f.spent} size="large" kind="neutral" context="spent" />
                  <p className="text-footnote text-ink-2">{f.summary}</p>
                </div>
              )
            }
          >
            <LineArea
              zeroBased
              series={[
                { id: 'actual', fill: 'tint', area: true, points: f.actual.map((p) => ({ t: day(p.date), y: p.cumulative })) },
                ...(f.projection.length ? [{ id: 'projection', fill: 'tint' as const, dashed: true, points: f.projection.map((p) => ({ t: day(p.date), y: p.cumulative })) }] : []),
              ]}
              domainX={[day(period.start), day(period.end)]}
              rules={f.limit ? [{ y: f.limit, label: `Budget ${money(f.limit, { compact: true })}` }] : []}
              xTicks={[
                { t: day(period.start), label: fmtDayMonth(period.start) },
                { t: day(period.end), label: fmtDayMonth(period.end) },
              ]}
              active={idx}
              onActive={setActive}
              label="Running total this month"
              valueText={(i) => `${fmtDateShort(f.actual[i].date)}, ${money(f.actual[i].cumulative)} spent so far`}
            />
          </ChartFrame>
          {current && f.forecast.reliable ? (
            <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t-[0.5px] border-hairline pt-4">
              <Fact label="Expected by month end">
                <Whole value={f.forecast.projected} size="title" />
              </Fact>
              <Fact label="Everyday spending a day">
                <Whole value={f.forecast.dailyRate} size="title" />
              </Fact>
              <Fact label="Bills still due">
                <Whole value={reserved} />
              </Fact>
              <Fact label={f.forecast.overBy !== null && f.forecast.overBy > 0 ? 'Over the budget by' : 'Under the budget by'}>
                {f.forecast.overBy === null ? <span className="text-ink-2">No budget set</span> : <Whole value={Math.abs(f.forecast.overBy)} />}
              </Fact>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
