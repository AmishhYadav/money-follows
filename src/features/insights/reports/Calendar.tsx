// A calendar of daily spending: a month as a grid with the dates in, or six months as a column per
// week. Darker means more; the level of a day is relative to your other days, not a fixed amount.

import { useMemo, useState } from 'react';
import { fmtDateLong, plural } from '@core/format.ts';
import { heatmap } from '@core/reports.ts';
import { Whole } from '@/features/budgets/parts';
import { useMoneyText } from '@/ui/Amount';
import { Segmented } from '@/ui/Controls';
import { ChartFrame, Heatmap, tableFrom } from '@/ui/charts';
import { useReportBooks, useReportPeriod, useWeekStart, useWindow } from '../data';
import { Fact, PeriodBar, Thin } from '../parts';

type Mode = 'month' | 'weeks';

export function CalendarReport() {
  const [mode, setMode] = useState<Mode>('month');
  const [offset, setOffset] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const books = useReportBooks();
  const money = useMoneyText();
  const weekStart = useWeekStart();
  const period = useReportPeriod(offset);
  const win = useWindow(6);
  const from = mode === 'month' ? period.start : win.from;
  const to = mode === 'month' ? period.end : win.to;
  const h = useMemo(() => heatmap(books, from, to), [books, from, to]);
  const idx = active !== null && active < h.days.length ? active : null;
  const day = idx !== null ? h.days[idx] : null;
  const label = (i: number) => `${fmtDateLong(h.days[i].date)}, ${h.days[i].amount > 0 ? money(h.days[i].amount) : 'nothing spent'}`;

  return (
    <section className="hero p-5" aria-label="Spending calendar">
      <div className="mb-4">
        <Segmented label="Calendar length" value={mode} onChange={(v) => { setMode(v); setActive(null); }} options={[{ value: 'month', label: 'Month' }, { value: 'weeks', label: '6 months' }]} />
      </div>
      {mode === 'month' ? <PeriodBar period={period} offset={offset} onChange={(n) => { setOffset(Math.min(0, n)); setActive(null); }} /> : null}
      {h.activeDays === 0 ? (
        <Thin>Nothing spent in this window. {plural(h.days.length, 'day')} checked.</Thin>
      ) : (
        <>
          <ChartFrame
            summary={h.summary}
            table={tableFrom(
              'Spending by day',
              [
                { label: 'Day', value: (d: (typeof h.days)[number]) => fmtDateLong(d.date) },
                { label: 'Spent', value: (d) => money(d.amount) },
              ],
              h.days.filter((d) => d.amount !== 0),
            )}
            readout={
              day ? (
                <div>
                  <p className="text-subhead text-ink-2">{fmtDateLong(day.date)}</p>
                  {day.amount > 0 ? <Whole value={day.amount} size="large" kind="neutral" context="spent" /> : <p className="type-display text-title2 text-ink-2">Nothing spent</p>}
                </div>
              ) : (
                <div>
                  <p className="text-subhead text-ink-2">{plural(h.activeDays, 'day')} with spending</p>
                  <Whole value={h.total} size="large" kind="neutral" context="spent in this window" />
                </div>
              )
            }
          >
            <Heatmap days={h.days} weekStart={weekStart} layout={mode} active={idx} onActive={setActive} label="Spending calendar" valueText={label} />
          </ChartFrame>
          <div className="mt-4 flex items-center gap-2 text-caption text-ink-2" aria-hidden>
            Less
            {[0.2, 0.42, 0.68, 1].map((o) => (
              <span key={o} className="size-3 rounded-[3px]" style={{ background: `color-mix(in oklab, var(--tint) ${o * 100}%, transparent)` }} />
            ))}
            More
          </div>
          {h.busiest ? (
            <div className="mt-5 border-t-[0.5px] border-hairline pt-4">
              <Fact label="Most in one day">
                <span className="mr-2 text-ink-2">{fmtDateLong(h.busiest.date)}</span>
                <Whole value={h.busiest.amount} />
              </Fact>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
