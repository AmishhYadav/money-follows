// Plan > Budgets: the month's overall limit, then each category budget with where it stands.
// Tapping either opens its own screen. Nothing here writes until you save in a sheet.

import { useState } from 'react';
import { Link } from 'react-router';
import { CaretRight, Plus, Sparkle } from '@phosphor-icons/react';
import type { BudgetEval } from '@core/budget.ts';
import { plural } from '@core/format.ts';
import { useCategoryMap, useMonthStart, usePeriod, useToday } from '@/data/hooks';
import { useMonthView } from '@/features/home/derive';
import { Button } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { ProgressBar } from '@/ui/Progress';
import { useBudgetAlerts } from './alerts';
import { BudgetSheet, type BudgetTarget } from './BudgetSheet';
import { PeriodButtons, StatusLine, Whole, periodRange, periodTitle, toneOf, useSwipePeriods } from './parts';
import { useUsualSpend } from './select';

const SEVERITY = { over: 0, close: 1, under: 2 } as const;
const TYPE_WORD = { fixed: 'Fixed', flexible: '', non_monthly: 'Non-monthly' } as const;

export function BudgetsPanel() {
  const [offset, setOffsetRaw] = useState(0);
  const setOffset = (n: number) => setOffsetRaw(Math.min(0, n));
  const period = usePeriod(offset);
  const month = useMonthView(period);
  const nudged = useBudgetAlerts(month.set, period);
  const swipe = useSwipePeriods(offset, setOffset);
  const startDay = useMonthStart();
  const today = useToday();
  const [sheet, setSheet] = useState<BudgetTarget | null>(null);
  const usual = useUsualSpend(null);

  const cats = month.set.categories.slice().sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status] || b.used - a.used);
  const range = periodRange(period, startDay);

  return (
    <div className="flex flex-col gap-4" {...swipe}>
      <div className="flex items-center justify-between gap-3 px-1">
        <div>
          <h2 className="text-headline font-semibold">{periodTitle(period, Number(today.slice(0, 4)))}</h2>
          <p className="text-footnote text-ink-2">{[range, month.current ? `${plural(month.daysLeft, 'day')} left` : 'Closed'].filter(Boolean).join(' · ')}</p>
        </div>
        <PeriodButtons offset={offset} onChange={setOffset} />
      </div>

      {month.overall ? <OverallCard month={month} nudge={month.current && nudged.has(month.overall.budget.id)} /> : <NoOverall current={month.current} onSet={() => setSheet({ kind: 'overall' })} />}

      {cats.length > 0 ? (
        <section aria-label="Category budgets">
          <h3 className="eyebrow mb-2 px-4">Categories</h3>
          <ul className="card-flat overflow-hidden">
            {cats.map((ev) => (
              <li key={ev.budget.id} className={`row ${month.current && nudged.has(ev.budget.id) ? 'm-nudge' : ''}`}>
                <CategoryBudgetRow ev={ev} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {month.current ? (
        <div className="flex flex-wrap gap-2 px-1">
          <Button variant="tinted" size="md" icon={<Plus size={17} weight="bold" aria-hidden />} onClick={() => setSheet({ kind: 'category' })}>
            Add a category budget
          </Button>
          {usual > 0 ? (
            <Link to="/budgets/setup" className="pressable relative inline-flex h-11 items-center gap-1.5 rounded-full bg-surface-2 px-5 text-callout font-medium text-ink">
              <Sparkle size={17} weight="fill" aria-hidden />
              Suggest from my spending
            </Link>
          ) : null}
        </div>
      ) : null}

      {!month.overall && cats.length === 0 && !month.current ? <p className="px-1 text-subhead text-ink-2">No budgets were set for this month.</p> : null}

      <BudgetSheet open={sheet !== null} onClose={() => setSheet(null)} target={sheet ?? { kind: 'overall' }} />
    </div>
  );
}

function NoOverall({ current, onSet }: { current: boolean; onSet: () => void }) {
  if (!current) return null;
  return (
    <button type="button" onClick={onSet} className="card pressable flex w-full items-center justify-between gap-3 px-4 py-4 text-left">
      <span>
        <span className="block text-headline font-semibold text-tint">Set a monthly limit</span>
        <span className="block text-subhead text-ink-2">Home then shows what's safe to spend today.</span>
      </span>
      <CaretRight size={16} weight="bold" className="shrink-0 text-ink-3" aria-hidden />
    </button>
  );
}

function OverallCard({ month, nudge }: { month: ReturnType<typeof useMonthView>; nudge: boolean }) {
  const ev = month.overall!;
  const over = ev.left < 0;
  return (
    <Link to="/budgets/overall" className={`card pressable block p-4 ${nudge ? 'm-nudge' : ''}`} aria-label="Monthly budget">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-subhead font-medium text-ink-2">Monthly budget</p>
          <Whole value={Math.abs(ev.left)} size="large" kind="neutral" context={over ? 'over the monthly budget' : 'left of the monthly budget'} />
          <span className="ml-1.5 text-subhead text-ink-2">{over ? 'over' : 'left'}</span>
        </div>
        <CaretRight size={16} weight="bold" className="mt-1 shrink-0 text-ink-3" aria-hidden />
      </div>
      <p className="mt-0.5 text-footnote text-ink-2">
        <Whole value={month.spent} size="inherit" tone={false} /> of <Whole value={ev.available} size="inherit" tone={false} />
        {ev.overridden ? ' · changed for this month' : ''}
      </p>
      <ProgressBar className="mt-3" value={ev.used} pace={month.current ? month.elapsed : undefined} tone={toneOf(ev.status)} label="Monthly budget used" />
      <StatusLine ev={ev} className="mt-3" />
      {month.current && month.safeToday !== null ? (
        <p className="mt-2 text-footnote text-ink-2">
          <Whole value={month.safeToday} size="inherit" tone={false} className="font-semibold text-ink" /> safe to spend today
          {month.billsLeft > 0 ? (
            <>
              , after <Whole value={month.billsLeft} size="inherit" tone={false} /> of bills
            </>
          ) : null}
          .
        </p>
      ) : null}
    </Link>
  );
}

function CategoryBudgetRow({ ev }: { ev: BudgetEval }) {
  const cats = useCategoryMap();
  const cat = ev.categoryId ? cats.get(ev.categoryId) : undefined;
  if (!cat) return null;
  const typeWord = TYPE_WORD[ev.type];
  return (
    <Link to={`/budgets/${cat.id}`} data-c={cat.color} className="group flex items-start gap-3 py-3 pr-4 pl-4 transition-colors hover:bg-press/60 active:bg-press [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
      <CategoryIcon icon={cat.icon} color={cat.color} size="md" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 break-words text-body font-medium">
            {cat.name}
            {typeWord ? <span className="ml-1.5 text-footnote font-normal text-ink-2">{typeWord}</span> : null}
          </span>
          <span className="shrink-0 text-subhead text-ink-2">
            <Whole value={ev.spent} size="inherit" tone={false} className="font-medium text-ink" /> of <Whole value={ev.available} size="inherit" tone={false} />
          </span>
        </span>
        <ProgressBar className="mt-2" height={6} value={ev.used} pace={ev.pace && ev.pace.fraction < 1 ? ev.pace.fraction : undefined} tone={toneOf(ev.status, true)} label={`${cat.name} budget used`} />
        <StatusLine ev={ev} short className="mt-1.5 !text-footnote" />
      </span>
    </Link>
  );
}
