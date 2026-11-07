// This month so far against the same stretch of the last three: category by category, with a tick
// on each bar where "usual" sits. Spending more than usual is information, not an alarm, so it is
// ink with an arrow and a word, never red.

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Equals } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import { comparePeriods, MIN_NOTABLE_CHANGE } from '@core/reports.ts';
import { useMonthStart, useToday } from '@/data/hooks';
import { Whole } from '@/features/budgets/parts';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { ProgressBar } from '@/ui/Progress';
import { useReportBooks, useReportPeriod } from '../data';
import { PeriodBar, Thin } from '../parts';

export function CompareReport() {
  const [offset, setOffset] = useState(0);
  const books = useReportBooks();
  const period = useReportPeriod(offset);
  const today = useToday();
  const startDay = useMonthStart();
  const c = useMemo(() => comparePeriods(books, period, today, startDay), [books, period, today, startDay]);
  const rows = c.categories.filter((x) => x.current > 0 || x.usual > 0).slice(0, 10);

  return (
    <section className="hero p-5" aria-label="Compared with usual">
      <PeriodBar period={period} offset={offset} onChange={(n) => setOffset(Math.min(0, n))} />
      {!c.reliable ? (
        <Thin>
          {c.periodsUsed < 2
            ? `Needs two earlier months of spending to say what's usual. ${plural(c.periodsUsed, 'earlier month')} so far.`
            : `Needs about five days of this month to compare. ${plural(c.days, 'day')} so far.`}
        </Thin>
      ) : (
        <>
          <p className="type-display text-title2 text-balance">{c.summary}</p>
          <p className="mt-2 text-subhead text-ink-2">
            <Whole value={c.current} size="inherit" tone={false} /> {offset === 0 ? `in the first ${plural(c.days, 'day')}` : 'in all'}, against{' '}
            <Whole value={c.usual} size="inherit" tone={false} /> usual over {plural(c.periodsUsed, 'month')}.
          </p>
          <ul className="mt-5 flex flex-col gap-5">
            {rows.map((r) => {
              const scale = Math.max(r.current, r.usual, 1) * 1.08;
              const noteworthy = Math.abs(r.delta) >= MIN_NOTABLE_CHANGE;
              const Icon = !noteworthy ? Equals : r.delta > 0 ? ArrowUp : ArrowDown;
              const word = !noteworthy ? 'about usual' : r.delta > 0 ? 'over' : 'under';
              return (
                <li key={r.id ?? 'none'} data-c={r.color}>
                  <div className="flex items-center gap-3">
                    <CategoryIcon icon={r.icon} color={r.color} soft size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body">{r.name}</p>
                      <p className="text-footnote text-ink-2">
                        <Whole value={r.current} size="inherit" tone={false} /> vs <Whole value={r.usual} size="inherit" tone={false} /> usual
                      </p>
                    </div>
                    <p className="flex shrink-0 items-center gap-1 text-subhead font-medium">
                      <Icon size={14} weight="bold" aria-hidden />
                      {noteworthy ? <Whole value={Math.abs(r.delta)} size="inherit" tone={false} /> : null}
                      <span className="text-ink-2">{word}</span>
                    </p>
                  </div>
                  <ProgressBar className="mt-2" height={6} value={r.current / scale} pace={r.usual / scale} tone="category" label={`${r.name}, ${word}`} />
                </li>
              );
            })}
          </ul>
          <p className="mt-5 text-footnote text-ink-2">The tick on each bar is your usual: the average of the same days in the earlier months.</p>
        </>
      )}
    </section>
  );
}
