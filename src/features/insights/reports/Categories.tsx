// Spending by category: the donut, then one level down (sub-categories), then the transactions that
// make a number. Each level's rows add up to the level above; the totals are the ledger's.

import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CaretLeft } from '@phosphor-icons/react';
import { addDays } from '@core/dates.ts';
import { fmtMonthKey, plural } from '@core/format.ts';
import { categoryInfo, comparePeriods, rowsForCategory, spendingByCategory, type CategorySlice } from '@core/reports.ts';
import { useMonthStart, useToday } from '@/data/hooks';
import { Whole } from '@/features/budgets/parts';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { useReportBooks, useReportPeriod } from '../data';
import { PeriodBar, TxnList } from '../parts';
import { SpendDonut } from '../SpendDonut';

/** Where the reader is: the top, a category's sub-categories, or the transactions behind a number. */
type Step = { kind: 'sub'; id: string } | { kind: 'txns'; id: string | null; scope: 'tree' | 'only' };

export function CategoriesReport() {
  const [params] = useSearchParams();
  const startDay = useMonthStart();
  const today = useToday();
  const thisYear = Number(today.slice(0, 4));
  const [offset, setOffset] = useState(() => Math.min(0, Number(params.get('p')) || 0));
  const [steps, setSteps] = useState<Step[]>(() => {
    const cat = params.get('cat');
    if (!cat) return [];
    return cat === 'none' ? [{ kind: 'txns', id: null, scope: 'tree' }] : [{ kind: 'sub', id: cat }];
  });
  const [shown, setShown] = useState(15);
  const books = useReportBooks();
  const period = useReportPeriod(offset);

  const step = steps[steps.length - 1];
  const top = useMemo(() => spendingByCategory(books, period.start, period.end), [books, period]);
  const usual = useMemo(() => comparePeriods(books, period, today, startDay), [books, period, today, startDay]);

  // A "sub" step that points at a category with no sub-categories (an old link) falls through to its transactions.
  const parentId = step?.kind === 'sub' ? step.id : undefined;
  const sub = useMemo(() => (parentId ? spendingByCategory(books, period.start, period.end, parentId) : null), [books, period, parentId]);
  const txnRows = useMemo(
    () => (step?.kind === 'txns' ? rowsForCategory(books, period.start, period.end, step.id, step.scope) : []),
    [books, period, step],
  );

  const go = (next: Step) => {
    setShown(15);
    setSteps((s) => [...s, next]);
  };
  const back = () => {
    setShown(15);
    setSteps((s) => s.slice(0, -1));
  };
  const openTop = (s: CategorySlice) => (s.hasChildren && s.id ? go({ kind: 'sub', id: s.id }) : go({ kind: 'txns', id: s.id, scope: 'tree' }));
  const openSub = (s: CategorySlice) => go({ kind: 'txns', id: s.id, scope: s.own ? 'only' : 'tree' });

  const crumb = steps.length ? (
    <button type="button" onClick={back} className="pressable -ml-2 mb-3 flex h-11 items-center gap-1 rounded-full pr-3 pl-1 text-callout font-medium text-tint">
      <CaretLeft size={18} weight="bold" aria-hidden />
      {steps.length > 1 ? (parentId === undefined ? categoryInfo(books, (steps[steps.length - 2] as { id: string }).id).name : 'Categories') : 'All categories'}
    </button>
  ) : null;

  let body;
  if (step?.kind === 'txns') {
    const info = categoryInfo(books, step.id);
    const total = txnRows.reduce((a, r) => a + r.spent, 0);
    const name = step.scope === 'only' ? `${info.name}, no sub-category` : info.name;
    const q = `cat:"${info.name}" after:${period.start} before:${addDays(period.end, 1)}`;
    body = (
      <>
        <div className="flex items-center gap-3">
          <CategoryIcon icon={info.icon} color={info.color} size="lg" />
          <div className="min-w-0 flex-1">
            <h3 className="type-display truncate text-title3">{name}</h3>
            <p className="text-footnote text-ink-2">{plural(txnRows.length, 'transaction')} · {fmtMonthKey(period.month, thisYear)}</p>
          </div>
        </div>
        <div className="mt-3 mb-4">
          <Whole value={total} size="large" kind="neutral" context={`spent on ${name}`} />
        </div>
        {txnRows.length ? (
          <TxnList rows={txnRows} shown={shown} onMore={() => setShown((n) => n + 20)} />
        ) : (
          <p className="text-subhead text-ink-2">Nothing here this period.</p>
        )}
        {step.id !== null && step.scope === 'tree' ? (
          <Link to={`/activity?q=${encodeURIComponent(q)}`} className="mt-3 inline-flex h-11 items-center text-callout font-semibold text-tint">
            See in Activity
          </Link>
        ) : null}
      </>
    );
  } else if (step?.kind === 'sub' && sub) {
    body = sub.slices.length ? (
      <SpendDonut spend={sub} totalLabel={sub.parent?.name ?? 'Spent'} emptyText="Nothing spent here." onOpen={openSub} />
    ) : (
      <p className="text-subhead text-ink-2">Nothing spent on {sub.parent?.name} this period.</p>
    );
  } else {
    body = (
      <SpendDonut
        spend={top}
        usual={usual}
        totalLabel={offset === 0 ? 'Spent so far' : 'Spent'}
        emptyText={`Nothing spent in ${fmtMonthKey(period.month, thisYear)}. ${plural(top.count, 'transaction')} counted.`}
        onOpen={openTop}
      />
    );
  }

  return (
    <section className="hero p-5" aria-label="Spending by category">
      <PeriodBar period={period} offset={offset} onChange={(n) => { setOffset(Math.min(0, n)); setSteps([]); setShown(15); }} />
      {crumb}
      {/* Remount on each step so the new level's chart draws in. */}
      <div key={steps.map((s) => (s.kind === 'sub' ? s.id : `${s.id}:${s.scope}`)).join('/') + period.start}>{body}</div>
      {step?.kind === 'sub' && sub && sub.parent ? (
        <p className="mt-3 text-footnote text-ink-2">
          {sub.parent.name} was <Whole value={sub.total} size="inherit" tone={false} /> in all.
        </p>
      ) : null}
    </section>
  );
}
