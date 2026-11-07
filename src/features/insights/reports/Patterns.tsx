// Which weekday and which part of the day cost the most. Weekdays are shown as a daily average, so a
// quiet Sunday and a busy Saturday compare fairly even when the window holds a different number of each.

import { useMemo, useState } from 'react';
import { plural } from '@core/format.ts';
import { weekdayPattern } from '@core/reports.ts';
import { Whole } from '@/features/budgets/parts';
import { useMoneyText } from '@/ui/Amount';
import { ProgressBar } from '@/ui/Progress';
import { Bars, ChartFrame, tableFrom } from '@/ui/charts';
import { useReportBooks, useWindow } from '../data';
import { Thin, WINDOWS, WindowPicker, sharePct, type WindowId } from '../parts';

export function PatternsReport() {
  const [win, setWin] = useState<WindowId>('3');
  const [active, setActive] = useState<number | null>(null);
  const books = useReportBooks();
  const money = useMoneyText();
  const w = useWindow(WINDOWS.find((x) => x.value === win)?.periods ?? 3);
  const p = useMemo(() => weekdayPattern(books, w.from, w.to), [books, w.from, w.to]);
  const idx = active;
  const day = idx !== null ? p.weekdays[idx] : null;
  const peak = Math.max(1, ...p.times.map((t) => t.total));
  const count = p.times.reduce((n, t) => n + t.count, 0);

  return (
    <section className="hero p-5" aria-label="Days and times">
      <WindowPicker value={win} onChange={(v) => { setWin(v); setActive(null); }} />
      {!p.busiestWeekday ? (
        <Thin>{p.summary} {plural(count, 'purchase')} in this window.</Thin>
      ) : (
        <>
          <ChartFrame
            summary={p.summary}
            table={tableFrom(
              'Spending by weekday',
              [
                { label: 'Weekday', value: (d: (typeof p.weekdays)[number]) => d.name },
                { label: 'Per day', value: (d) => money(d.average) },
                { label: 'Total', value: (d) => money(d.total) },
              ],
              p.weekdays,
            )}
            readout={
              day ? (
                <div>
                  <p className="text-subhead text-ink-2">{day.name}s, a day on average</p>
                  <Whole value={day.average} size="large" kind="neutral" context={`a day on ${day.name}s`} />
                  <p className="text-footnote text-ink-2">
                    <Whole value={day.total} size="inherit" tone={false} /> over {plural(day.days, day.name)}
                  </p>
                </div>
              ) : (
                <div>
                  <p className="text-subhead text-ink-2">{p.busiestWeekday.name}s cost the most</p>
                  <Whole value={p.busiestWeekday.average} size="large" kind="neutral" context="a day on the busiest weekday" />
                  <p className="text-footnote text-ink-2">a day on average</p>
                </div>
              )
            }
          >
            <Bars
              series={[{ id: 'avg', fill: 'tint' }]}
              slots={p.weekdays.map((d) => ({ key: String(d.weekday), label: d.name.slice(0, 3), values: [Math.max(0, d.average)] }))}
              active={idx}
              onActive={setActive}
              label="Spending by weekday"
              valueText={(i) => `${p.weekdays[i].name}, ${money(p.weekdays[i].average)} a day`}
              labelWidth={28}
            />
          </ChartFrame>

          <h3 className="mt-7 mb-3 text-subhead font-semibold text-ink-2">Time of day</h3>
          <ul className="flex flex-col gap-4">
            {p.times.map((t) => (
              <li key={t.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-body">
                    {t.name} <span className="text-footnote text-ink-2">{t.hours}</span>
                  </p>
                  <p className="shrink-0 text-subhead text-ink-2">
                    {sharePct(t.share)} · <Whole value={t.total} size="inherit" tone={false} />
                  </p>
                </div>
                <ProgressBar className="mt-1.5" height={6} value={t.total / peak} tone="tint" label={`${t.name}, ${sharePct(t.share)} of spending`} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
