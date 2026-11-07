// The year in review: the calendar year to date as a few cards (total, month by month, categories,
// payees and habits, what you kept), each shareable as an image. Calendar months, not budget
// periods, so the year reads the way people say it.

import { useMemo, useState } from 'react';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { fmtDateLong, fmtMonthKey, plural } from '@core/format.ts';
import { yearReview, type YearReview } from '@core/reports.ts';
import { useToday } from '@/data/hooks';
import { Whole } from '@/features/budgets/parts';
import { haptic } from '@/lib/haptics';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { ProgressBar } from '@/ui/Progress';
import { Screen } from '@/ui/Screen';
import { useMoneyText } from '@/ui/Amount';
import { Bars } from '@/ui/charts';
import { useReportBooks, useSay } from './data';
import { Fact, Thin, sharePct } from './parts';
import { StoryCards, type Story } from './StoryCards';

export function YearScreen() {
  const today = useToday();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const books = useReportBooks();
  const say = useSay();
  const first = books.rows[0] ? Number(books.rows[0].date.slice(0, 4)) : thisYear;
  const y = useMemo(() => yearReview(books, year, today), [books, year, today]);
  const stories = useMemo(() => buildStories(y, say), [y, say]);
  const step = (n: number) => {
    haptic();
    setYear((v) => Math.max(first, Math.min(thisYear, v + n)));
  };
  const btn = 'pressable relative grid size-9 place-items-center rounded-full bg-surface-2 text-ink before:absolute before:-inset-1 disabled:opacity-30';

  return (
    <Screen title="Year in review" large={false} back backTo="/insights" width="wide" ambient>
      <div className="mx-auto max-w-[900px]">
        <div className="mb-4 flex items-center justify-between gap-3 px-1">
          <h2 className="type-display text-title2">{year}</h2>
          <div className="flex items-center gap-1.5">
            <button type="button" className={btn} aria-label="Previous year" disabled={year <= first} onClick={() => step(-1)}>
              <CaretLeft size={16} weight="bold" aria-hidden />
            </button>
            <button type="button" className={btn} aria-label="Next year" disabled={year >= thisYear} onClick={() => step(1)}>
              <CaretRight size={16} weight="bold" aria-hidden />
            </button>
          </div>
        </div>
        {y.spent <= 0 ? (
          <Thin to="/insights" action="Back to Insights">
            Nothing logged in {year}. {plural(y.count, 'transaction')} counted.
          </Thin>
        ) : (
          <StoryCards key={year} stories={stories} label={`${year} in review`} />
        )}
      </div>
    </Screen>
  );
}

function buildStories(y: YearReview, say: (m: number) => string): Story[] {
  const out: Story[] = [];
  const running = y.to < `${y.year}-12-31`;

  out.push({
    id: 'total',
    title: String(y.year),
    card: { title: String(y.year), lead: running ? 'You have spent' : 'You spent', hero: say(y.spent), sub: `Across ${plural(y.activeDays, 'day')} and ${plural(y.count, 'transaction')}.` },
    render: () => (
      <>
        <p className="text-subhead text-ink-2">{running ? 'You have spent' : 'You spent'}</p>
        <div className="mt-1">
          <Whole value={y.spent} size="hero" kind="neutral" context={`spent in ${y.year}`} />
        </div>
        <p className="mt-3 text-callout text-ink-2">
          Across {plural(y.activeDays, 'day')} and {plural(y.count, 'transaction')}.
        </p>
        {y.categories[0] ? <p className="mt-auto pt-6 text-callout text-ink-2">Most of it went on <span className="font-semibold text-ink">{y.categories[0].name}</span>.</p> : null}
      </>
    ),
  });

  const withData = y.months.points.filter((p) => p.spent > 0);
  if (withData.length >= 2 && y.highestMonth) {
    const hi = y.highestMonth;
    const lo = y.lowestMonth;
    const hiName = fmtMonthKey(hi.month);
    out.push({
      id: 'months',
      title: 'Month by month',
      card: {
        title: 'Month by month',
        lead: String(y.year),
        sub: `${hiName} was the highest at ${say(hi.spent)}${lo ? `; ${fmtMonthKey(lo.month)} the lowest at ${say(lo.spent)}` : ''}.`,
        rows: withData.slice(-6).map((p) => ({ label: fmtMonthKey(p.month), value: say(p.spent), bar: { fraction: p.spent / hi.spent, color: 'gray' as const } })),
      },
      render: (seen) => <MonthsCard y={y} seen={seen} />,
    });
  }

  if (y.categories.length) {
    const top = y.categories.slice(0, 5);
    const max = top[0].amount;
    out.push({
      id: 'categories',
      title: 'Where it went',
      card: { title: 'Where it went', lead: String(y.year), rows: top.map((c) => ({ label: c.name, value: say(c.amount), bar: { fraction: c.amount / max, color: c.color } })) },
      render: () => (
        <ul className="flex flex-col gap-4">
          {top.map((c) => (
            <li key={c.id ?? 'none'} data-c={c.color}>
              <div className="flex items-center gap-3">
                <CategoryIcon icon={c.icon} color={c.color} soft size="sm" />
                <span className="min-w-0 flex-1 truncate text-body">{c.name}</span>
                <Whole value={c.amount} kind="expense" />
              </div>
              <ProgressBar className="mt-2" height={6} value={c.amount / max} tone="category" label={`${c.name}, ${sharePct(c.share)}`} />
            </li>
          ))}
        </ul>
      ),
    });
  }

  if (y.topPayees.length || y.busiestWeekday || y.busiest) {
    const rows = [
      ...y.topPayees.map((p) => ({ label: p.name, value: say(p.amount) })),
    ];
    const day = y.busiestWeekday ? `${y.busiestWeekday.name}s cost the most, about ${say(y.busiestWeekday.average)} a day.` : undefined;
    out.push({
      id: 'habits',
      title: 'Your habits',
      card: { title: 'Your habits', lead: String(y.year), sub: [day, y.busiest ? `Your biggest day was ${fmtDateLong(y.busiest.date)}: ${say(y.busiest.amount)}.` : null].filter(Boolean).join(' '), rows },
      render: () => (
        <>
          {y.topPayees.length ? (
            <>
              <p className="text-subhead text-ink-2">Paid the most to</p>
              <ol className="mt-2 flex flex-col">
                {y.topPayees.map((p) => (
                  <li key={p.key} className="flex items-baseline justify-between gap-3 border-b-[0.5px] border-hairline py-2.5 last:border-b-0">
                    <span className="min-w-0 truncate text-body">{p.name}</span>
                    <Whole value={p.amount} kind="expense" />
                  </li>
                ))}
              </ol>
            </>
          ) : null}
          <div className="mt-auto flex flex-col gap-3 pt-5">
            {y.busiestWeekday ? (
              <Fact label="Costliest weekday">
                <span className="font-semibold">{y.busiestWeekday.name}s</span> <span className="text-ink-2">· </span>
                <Whole value={y.busiestWeekday.average} size="inherit" tone={false} /> <span className="text-ink-2">a day</span>
              </Fact>
            ) : null}
            {y.busiest ? (
              <Fact label="Biggest day">
                {fmtDateLong(y.busiest.date)} <span className="text-ink-2">· </span>
                <Whole value={y.busiest.amount} size="inherit" tone={false} />
              </Fact>
            ) : null}
          </div>
        </>
      ),
    });
  }

  if (y.income > 0) {
    const kept = y.net;
    const sub = kept >= 0 ? (y.savingsRate !== null ? `You kept ${sharePct(y.savingsRate)} of what came in.` : 'Left after spending.') : `${say(-kept)} more went out than came in.`;
    out.push({
      id: 'kept',
      title: kept >= 0 ? 'What you kept' : 'In and out',
      card: { title: kept >= 0 ? 'What you kept' : 'In and out', lead: String(y.year), hero: say(Math.abs(kept)), sub, rows: [{ label: 'Money in', value: say(y.income) }, { label: 'Money out', value: say(y.spent) }] },
      render: () => (
        <>
          <p className="text-subhead text-ink-2">{kept >= 0 ? 'Left after spending' : 'More out than in'}</p>
          <div className="mt-1">
            <Whole value={Math.abs(kept)} size="hero" kind="neutral" context={kept >= 0 ? 'kept' : 'more out than in'} />
          </div>
          <p className="mt-3 text-callout text-ink-2">{sub}</p>
          <div className="mt-auto grid grid-cols-2 gap-3 border-t-[0.5px] border-hairline pt-4">
            <Fact label="Money in">
              <Whole value={y.income} kind="income" />
            </Fact>
            <Fact label="Money out">
              <Whole value={y.spent} kind="expense" />
            </Fact>
          </div>
        </>
      ),
    });
  }
  return out;
}

function MonthsCard({ y, seen }: { y: YearReview; seen: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const money = useMoneyText();
  const pts = y.months.points;
  const hi = y.highestMonth;
  const idx = active;
  return (
    <>
      <p className="type-display text-title3 text-balance">{hi ? `${fmtMonthKey(hi.month)} was the costliest month.` : ''}</p>
      <div className="mt-1 mb-4 min-h-[2.6rem]">
        {idx !== null ? (
          <>
            <p className="text-footnote text-ink-2">{fmtMonthKey(pts[idx].month)}</p>
            <Whole value={pts[idx].spent} size="title" kind="neutral" />
          </>
        ) : hi ? (
          <>
            <p className="text-footnote text-ink-2">{fmtMonthKey(hi.month)}</p>
            <Whole value={hi.spent} size="title" kind="neutral" />
          </>
        ) : null}
      </div>
      <div className="mt-auto">
        {seen ? (
          <Bars
            series={[{ id: 's', fill: 'tint' }]}
            slots={pts.map((p) => ({ key: p.month, label: fmtMonthKey(p.month, undefined, true).slice(0, 1), values: [Math.max(0, p.spent)] }))}
            active={idx}
            onActive={setActive}
            label="Spending by month"
            valueText={(i) => `${fmtMonthKey(pts[i].month)}, ${money(pts[i].spent)}`}
            labelWidth={14}
            height={170}
          />
        ) : (
          <div style={{ height: 170 }} />
        )}
      </div>
    </>
  );
}
