// The monthly recap: the month that just finished as a few cards, each one shareable as an image.
// It opens on the latest finished period; earlier ones are a tap back. Cards that have nothing to
// say (no income, no usual to compare with) are left out rather than shown empty.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { fmtDateLong, fmtMonthKey, plural } from '@core/format.ts';
import { recap, type Recap } from '@core/reports.ts';
import { useMonthStart, usePeriod, useToday } from '@/data/hooks';
import { Whole, PeriodButtons } from '@/features/budgets/parts';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { ProgressBar } from '@/ui/Progress';
import { Screen } from '@/ui/Screen';
import { useReportBooks, useSay } from './data';
import { Fact, Thin, sharePct } from './parts';
import { StoryCards, type Story } from './StoryCards';

export function RecapScreen() {
  // 0 would be the running month; a recap is of one that has finished.
  const [offset, setOffset] = useState(-1);
  const books = useReportBooks();
  const period = usePeriod(offset);
  const today = useToday();
  const startDay = useMonthStart();
  const say = useSay();
  const thisYear = Number(today.slice(0, 4));
  const r = useMemo(() => recap(books, period, today, startDay), [books, period, today, startDay]);
  const earliest = books.rows[0]?.date;
  const stories = useMemo(() => buildStories(r, say, thisYear), [r, say, thisYear]);
  const month = fmtMonthKey(period.month, thisYear);

  return (
    <Screen title="Recap" large={false} back backTo="/insights" width="wide" ambient>
      <div className="mx-auto max-w-[900px]">
        <div className="mb-4 flex items-center justify-between gap-3 px-1">
          <h2 className="type-display text-title2">{month}</h2>
          {/* The buttons treat 0 as the newest; a recap's newest is the month before it. */}
          <PeriodButtons offset={offset + 1} onChange={(n) => setOffset(Math.min(-1, n - 1))} />
        </div>
        {r.spent <= 0 && r.income <= 0 ? (
          <Thin to="/insights" action="Back to Insights">
            Nothing was logged in {month}.{earliest && period.end < earliest ? ' That is before your first entry.' : ''}
          </Thin>
        ) : (
          <StoryCards key={period.start} stories={stories} label={`${month} recap`} />
        )}
      </div>
    </Screen>
  );
}

function buildStories(r: Recap, say: (m: number) => string, thisYear: number): Story[] {
  const month = fmtMonthKey(r.period.month, thisYear);
  const out: Story[] = [];

  const vs = r.previousSpent !== null ? r.spent - r.previousSpent : null;
  const vsText = vs === null ? null : vs === 0 ? 'The same as the month before.' : `${say(Math.abs(vs))} ${vs > 0 ? 'more' : 'less'} than the month before.`;
  out.push({
    id: 'total',
    title: month,
    card: { title: month, lead: 'You spent', hero: say(r.spent), sub: [vsText, `${plural(r.count, 'transaction')}.`].filter(Boolean).join(' ') },
    render: () => (
      <>
        <p className="text-subhead text-ink-2">You spent</p>
        <div className="mt-1">
          <Whole value={r.spent} size="hero" kind="neutral" context={`spent in ${month}`} />
        </div>
        {vsText ? <p className="mt-3 text-callout text-ink-2">{vsText}</p> : null}
        <p className="mt-auto pt-6 text-callout text-ink-2">
          {plural(r.count, 'transaction')}
          {r.categories[0] ? <>, most on <span className="font-semibold text-ink">{r.categories[0].name}</span></> : null}.
        </p>
      </>
    ),
  });

  if (r.categories.length) {
    const top = r.categories.slice(0, 4);
    const max = top[0].amount;
    out.push({
      id: 'categories',
      title: 'Where it went',
      card: {
        title: 'Where it went',
        lead: month,
        sub: `${top[0].name} took ${sharePct(top[0].share)}.`,
        rows: top.map((c) => ({ label: c.name, value: say(c.amount), bar: { fraction: c.amount / max, color: c.color } })),
      },
      render: () => (
        <>
          <p className="type-display text-title3 text-balance">
            {top[0].name} took the most, {sharePct(top[0].share)} of it.
          </p>
          <ul className="mt-5 flex flex-col gap-4">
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
        </>
      ),
    });
  }

  const big = r.compare.reliable ? r.compare.largest : null;
  if (r.compare.reliable) {
    const text = r.compare.summary;
    out.push({
      id: 'usual',
      title: 'Against your usual',
      card: { title: 'Against your usual', lead: month, sub: text, rows: big ? [{ label: big.name, value: `${big.delta > 0 ? '+' : '−'}${say(Math.abs(big.delta))}` }] : undefined },
      render: () => (
        <>
          <p className="type-display text-title2 text-balance">{text}</p>
          <p className="mt-3 text-callout text-ink-2">
            <Whole value={r.compare.current} size="inherit" tone={false} /> in {month}, against <Whole value={r.compare.usual} size="inherit" tone={false} /> in an average month.
          </p>
          <Link to="/insights/compare" className="mt-auto inline-flex h-11 items-center pt-6 text-callout font-semibold text-tint">
            See each category
          </Link>
        </>
      ),
    });
  }

  if (r.income > 0) {
    const kept = r.net;
    const rate = r.savingsRate;
    const sub = kept >= 0 ? (rate !== null ? `You kept ${sharePct(rate)} of what came in.` : 'Left after spending.') : `${say(-kept)} more went out than came in.`;
    out.push({
      id: 'kept',
      title: kept >= 0 ? 'What you kept' : 'In and out',
      card: {
        title: kept >= 0 ? 'What you kept' : 'In and out',
        lead: month,
        hero: say(Math.abs(kept)),
        sub,
        rows: [
          { label: 'Money in', value: say(r.income) },
          { label: 'Money out', value: say(r.spent) },
        ],
      },
      render: () => (
        <>
          <p className="text-subhead text-ink-2">{kept >= 0 ? 'Left after spending' : 'More out than in'}</p>
          <div className="mt-1">
            <Whole value={Math.abs(kept)} size="hero" kind="neutral" context={kept >= 0 ? 'kept' : 'more out than in'} />
          </div>
          <p className="mt-3 text-callout text-ink-2">{sub}</p>
          <div className="mt-auto grid grid-cols-2 gap-3 border-t-[0.5px] border-hairline pt-4">
            <Fact label="Money in">
              <Whole value={r.income} kind="income" />
            </Fact>
            <Fact label="Money out">
              <Whole value={r.spent} kind="expense" />
            </Fact>
          </div>
        </>
      ),
    });
  }

  if (r.busiest) {
    const b = r.busiest;
    const payee = r.topPayee;
    const sub = payee ? `${payee.name} got the most from you: ${say(payee.amount)}.` : undefined;
    out.push({
      id: 'day',
      title: 'Your biggest day',
      card: { title: 'Your biggest day', lead: fmtDateLong(b.date), hero: say(b.amount), sub },
      render: () => (
        <>
          <p className="text-subhead text-ink-2">{fmtDateLong(b.date)}</p>
          <div className="mt-1">
            <Whole value={b.amount} size="hero" kind="neutral" context="spent that day" />
          </div>
          <p className="mt-3 text-callout text-ink-2">{plural(b.count, 'purchase')} that day.</p>
          {payee ? (
            <p className="mt-auto pt-6 text-callout">
              <span className="text-ink-2">Most paid to </span>
              <span className="font-semibold">{payee.name}</span>
              <span className="text-ink-2">: </span>
              <Whole value={payee.amount} size="inherit" tone={false} />
            </p>
          ) : null}
        </>
      ),
    });
  }
  return out;
}

