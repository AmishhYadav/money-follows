// Insights: the answer to "where did it go?" first (this month as a donut, with how it compares to
// usual), then a short, grouped list of the other reports. One chart is the hero; everything else
// is a quiet row that opens its own screen.

import { useMemo, useState } from 'react';
import { Info } from '@phosphor-icons/react';
import { diffDays } from '@core/dates.ts';
import { fmtMonthKey } from '@core/format.ts';
import { comparePeriods, spendingByCategory } from '@core/reports.ts';
import { useMonthStart, usePeriod, useToday } from '@/data/hooks';
import { PlateRow } from '@/features/accounts/PlateRow';
import { Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { REPORT_GROUPS, REPORTS } from './catalog';
import { useReportBooks } from './data';
import { PeriodBar } from './parts';
import { SpendDonut } from './SpendDonut';
import { NotesList } from '@/features/claude/NotesList';

export function InsightsScreen() {
  const [offset, setOffset] = useState(0);
  const books = useReportBooks();
  const period = usePeriod(offset);
  const today = useToday();
  const startDay = useMonthStart();
  const spend = useMemo(() => spendingByCategory(books, period.start, period.end), [books, period]);
  const usual = useMemo(() => comparePeriods(books, period, today, startDay), [books, period, today, startDay]);
  const current = usePeriod(0);
  const thisYear = Number(today.slice(0, 4));
  // The recap of the month just finished is worth a nudge for the first days of the new one.
  const previous = usePeriod(-1);
  const recapReady = diffDays(current.start, today) < 5 && previous.month !== current.month;

  return (
    <Screen title="Insights" backTitle="Insights" ambient width="wide">
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-6">
        <section className="hero p-5" aria-label="Spending by category">
          <PeriodBar period={period} offset={offset} onChange={(n) => setOffset(Math.min(0, n))} />
          <SpendDonut
            spend={spend}
            usual={usual}
            totalLabel={offset === 0 ? 'Spent so far' : 'Spent'}
            emptyText={`Nothing spent in ${fmtMonthKey(period.month, thisYear)} yet. ${spend.count === 0 ? 'Add an expense and it shows up here.' : ''}`.trim()}
            limit={5}
            rowTo={(s) => `/insights/categories?cat=${s.id ?? 'none'}&p=${offset}`}
          />
          {usual.reliable ? (
            <p className="mt-3 flex items-start gap-2 border-t-[0.5px] border-hairline pt-3 text-subhead text-ink-2">
              <Info size={18} weight="fill" className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
              <span>{usual.summary}</span>
            </p>
          ) : null}
          {spend.slices.length > 5 ? (
            <PlateRow
              icon="circles-three"
              color="gray"
              soft
              size="sm"
              title="All categories"
              subtitle={`${spend.slices.length} with spending`}
              to={`/insights/categories?p=${offset}`}
              className="-mx-5 mt-1 !w-[calc(100%+2.5rem)]"
            />
          ) : null}
        </section>

        <div className="flex flex-col gap-5">
          <Section title="Reviews">
            <PlateRow icon="confetti" color="pink" soft title="Monthly recap" subtitle={recapReady ? `${fmtMonthKey(previous.month, thisYear)} is ready` : 'The month in a few cards'} to="/recap" />
            <PlateRow icon="star" color="yellow" soft title="Year in review" subtitle={`${thisYear} so far, to share`} to="/year" />
          </Section>
          {REPORT_GROUPS.map((g) => (
            <Section key={g.title} title={g.title}>
              {g.ids.map((id) => {
                const r = REPORTS[id];
                return <PlateRow key={id} icon={r.icon} color={r.color} soft title={r.title} subtitle={r.blurb} to={`/insights/${id}`} />;
              })}
            </Section>
          ))}
          <NotesList />
        </div>
      </div>
    </Screen>
  );
}
