// One budget in full: what is left, how it compares with the pace line, what carried in, the
// forecast, the months before it and the spending behind it. `/budgets/overall` is the monthly
// limit; `/budgets/<category id>` is a category budget.

import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { PencilSimple } from '@phosphor-icons/react';
import { childrenOf, forecastMonthEnd, roundToUnit, safeToSpend, type BudgetEval } from '@core/budget.ts';
import { fmtRelativeDay, plural } from '@core/format.ts';
import { useBack } from '@/lib/nav';
import { useAccounts, useCategoryMap, useLedger, useMonthStart, useMoneyFormat, usePeriod, useTable, useToday } from '@/data/hooks';
import { useMonthView } from '@/features/home/derive';
import { Screen } from '@/ui/Screen';
import { useMoneyText } from '@/ui/Amount';
import { ActionSheet } from '@/ui/Sheet';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { ProgressBar } from '@/ui/Progress';
import { Row, Section } from '@/ui/List';
import { TxnRow } from '@/ui/TxnRow';
import { toast } from '@/ui/Toast';
import { haptic } from '@/lib/haptics';
import { clearOverride, deleteBudget } from './data';
import { BudgetSheet } from './BudgetSheet';
import { PeriodButtons, StatusLine, Whole, periodRange, periodTitle, toneOf, useSwipePeriods } from './parts';
import { useBudgetHistory, usePlannedGoals, useReserved } from './select';

export function BudgetScreen() {
  const { categoryId: param = 'overall' } = useParams();
  const categoryId = param === 'overall' ? null : param;
  const goBack = useBack('/plan');
  const [offset, setOffsetRaw] = useState(0);
  const setOffset = (n: number) => setOffsetRaw(Math.min(0, n));
  const period = usePeriod(offset);
  const month = useMonthView(period);
  const swipe = useSwipePeriods(offset, setOffset);
  const cats = useCategoryMap();
  const cat = categoryId ? cats.get(categoryId) : undefined;
  const ev: BudgetEval | null = categoryId === null ? month.overall : (month.set.categories.find((e) => e.categoryId === categoryId) ?? null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const title = categoryId === null ? 'Monthly budget' : (cat?.name ?? 'Budget');

  return (
    <Screen title={title} large={false} back="Plan" backTo="/plan">
      <div className="flex flex-col gap-4" {...swipe}>
        <PeriodRow offset={offset} onChange={setOffset} />
        {ev ? (
          <>
            <Hero ev={ev} month={month} categoryId={categoryId} />
            {month.current ? (
              <Button block size="lg" icon={<PencilSimple size={19} weight="bold" aria-hidden />} onClick={() => setEditing(true)}>
                Change budget
              </Button>
            ) : null}
            <Details ev={ev} month={month} categoryId={categoryId} />
            <Earlier categoryId={categoryId} period={period} />
            <Spending ev={ev} period={period} />
            {month.current ? (
              <div className="flex justify-center pt-2">
                <Button variant="destructive-plain" onClick={() => setConfirming(true)}>
                  Delete budget
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <Card>
            <p className="text-headline font-semibold">{month.current ? 'No budget here yet' : 'No budget for this month'}</p>
            <p className="mt-1 text-subhead text-ink-2">{month.current ? 'Set an amount to see where you stand.' : 'Nothing was set up for this month.'}</p>
            {month.current ? (
              <Button className="mt-4" onClick={() => setEditing(true)}>
                Set a budget
              </Button>
            ) : null}
          </Card>
        )}
      </div>
      <BudgetSheet open={editing} onClose={() => setEditing(false)} target={categoryId === null ? { kind: 'overall' } : { kind: 'category', categoryId }} />
      <ActionSheet
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Delete the ${title} budget?`}
        message="It stays in Recently deleted for 30 days."
        actions={[
          {
            label: 'Delete budget',
            tone: 'destructive',
            onSelect: () => {
              if (!ev) return;
              const saved = deleteBudget(ev.budget.id);
              if (!saved) return;
              haptic();
              goBack();
              toast(`${title} budget deleted.`, { action: { label: 'Undo', run: saved.undo } });
            },
          },
        ]}
      />
    </Screen>
  );
}

function PeriodRow({ offset, onChange }: { offset: number; onChange: (n: number) => void }) {
  const period = usePeriod(offset);
  const startDay = useMonthStart();
  const today = useToday();
  const range = periodRange(period, startDay);
  return (
    <div className="flex items-center justify-between gap-3 px-1">
      <div>
        <h2 className="text-headline font-semibold">{periodTitle(period, Number(today.slice(0, 4)))}</h2>
        {range ? <p className="text-footnote text-ink-2">{range}</p> : null}
      </div>
      <PeriodButtons offset={offset} onChange={onChange} />
    </div>
  );
}

function Hero({ ev, month, categoryId }: { ev: BudgetEval; month: ReturnType<typeof useMonthView>; categoryId: string | null }) {
  const cats = useCategoryMap();
  const cat = categoryId ? cats.get(categoryId) : undefined;
  const over = ev.left < 0;
  return (
    <section className="hero p-5" data-c={cat?.color} aria-label="Budget summary">
      <div className="flex items-center gap-2">
        {cat ? <CategoryIcon icon={cat.icon} color={cat.color} size="xs" /> : null}
        <p className="text-subhead font-medium text-ink-2">{over ? 'Over by' : month.current ? 'Left this month' : 'Left at the end'}</p>
      </div>
      <div className="mt-1">
        <Whole value={Math.abs(ev.left)} size="hero" roll kind="neutral" context={over ? 'over budget' : 'left'} />
      </div>
      <p className="mt-0.5 text-subhead text-ink-2">
        <Whole value={ev.spent} size="inherit" tone={false} /> spent of <Whole value={ev.available} size="inherit" tone={false} />
      </p>
      <ProgressBar className="mt-4" value={ev.used} pace={month.current && ev.pace && ev.pace.fraction < 1 ? ev.pace.fraction : undefined} tone={toneOf(ev.status, !!cat)} label="Budget used" />
      <StatusLine ev={ev} className="mt-3" />
    </section>
  );
}

function Details({ ev, month, categoryId }: { ev: BudgetEval; month: ReturnType<typeof useMonthView>; categoryId: string | null }) {
  const money = useMoneyText();
  const fmt = useMoneyFormat();
  const today = useToday();
  const overall = categoryId === null;
  // Bills and goal savings come off the overall limit only; a category has no bills of its own to reserve.
  const reserved = useReserved(month.period);
  const plannedGoals = usePlannedGoals(month.period);
  const perDay = month.current
    ? safeToSpend({ limit: ev.available, spent: ev.spent, reserved: overall ? reserved : 0, plannedGoals: overall ? plannedGoals : 0, daysLeft: month.daysLeft })
    : null;
  const forecast = useMemo(() => {
    if (!month.current) return null;
    if (overall) return month.forecast;
    const f = forecastMonthEnd({ spent: ev.spent, limit: ev.available, period: month.period, today });
    return f.reliable ? f : null;
  }, [month, ev, overall, today]);
  return (
    <Section title="This month" footer={ev.carry !== 0 ? 'Rollover adds what was left from earlier months, and takes off what was overspent.' : undefined}>
      <Row
        title="Budget"
        subtitle={ev.overridden ? `Changed for this month. Usually ${money(ev.base)}.` : undefined}
        detail={<Whole value={ev.limit} tone={false} />}
        accessory={
          ev.overridden && month.current ? (
            <button
              type="button"
              className="pressable relative -mr-1 h-8 rounded-full px-3 text-subhead font-medium text-tint before:absolute before:-inset-y-1.5 before:inset-x-0"
              onClick={() => {
                const saved = clearOverride(ev.budget.id, month.period.start);
                if (saved) toast(`Back to ${money(ev.base)} for this month.`, { action: { label: 'Undo', run: saved.undo } });
              }}
            >
              Use {money(ev.base, { compact: true })}
            </button>
          ) : undefined
        }
      />
      {ev.budget.rollover || ev.carry !== 0 ? <Row title={ev.carry >= 0 ? 'Carried over' : 'Overspent last time'} detail={<Whole value={Math.abs(ev.carry)} tone={false} />} /> : null}
      <Row title="Spent" detail={<Whole value={ev.spent} tone={false} />} />
      {month.current && ev.pace ? <Row title="Expected by today" subtitle={`Day ${ev.pace.day} of ${ev.pace.days}`} detail={<Whole value={ev.pace.expected} tone={false} />} /> : null}
      {perDay !== null && ev.left > 0 ? (
        <Row
          title="Safe to spend per day"
          subtitle={overall && reserved > 0 ? `After ${money(reserved)} of bills still due` : `${plural(month.daysLeft, 'day')} left, today included`}
          detail={<Whole value={perDay} tone={false} />}
        />
      ) : null}
      {forecast && forecast.overBy !== null ? (
        <Row
          title="Month-end forecast"
          subtitle={`${forecast.overBy > 0 ? 'Over' : 'Under'} by ${money(Math.abs(roundToUnit(forecast.overBy, fmt.currency)))} at this pace`}
          detail={<Whole value={forecast.projected} tone={false} />}
        />
      ) : null}
    </Section>
  );
}

function Earlier({ categoryId, period }: { categoryId: string | null; period: ReturnType<typeof usePeriod> }) {
  const history = useBudgetHistory(categoryId, period, 6);
  const today = useToday();
  if (!history.length) return null;
  return (
    <Section title="Earlier months">
      {history.map(({ period: p, ev }) => (
        <Row
          key={p.start}
          title={periodTitle(p, Number(today.slice(0, 4)))}
          subtitle={
            <span className="flex items-center gap-1.5">
              <span>{ev.word}</span>
              <span aria-hidden>·</span>
              <Whole value={ev.spent} size="inherit" tone={false} /> of <Whole value={ev.available} size="inherit" tone={false} />
            </span>
          }
          accessory={
            <span className="w-16 shrink-0">
              <ProgressBar height={8} value={ev.used} tone={toneOf(ev.status)} label={`${periodTitle(p, Number(today.slice(0, 4)))} used`} />
            </span>
          }
        />
      ))}
    </Section>
  );
}

function Spending({ ev, period }: { ev: BudgetEval; period: ReturnType<typeof usePeriod> }) {
  const { txns, dateOf } = useLedger();
  const catRows = useTable('categories');
  const cats = useCategoryMap();
  const accounts = useAccounts();
  const today = useToday();
  const rows = useMemo(() => {
    // A category budget covers the category and its sub-categories.
    const family = new Set<string>();
    if (ev.categoryId) {
      family.add(ev.categoryId);
      for (const k of childrenOf(Object.values(catRows)).get(ev.categoryId) ?? []) family.add(k);
    }
    const out: typeof txns = [];
    for (const t of txns) {
      const d = dateOf.get(t.id)!;
      if (d > period.end) continue;
      if (d < period.start) break; // newest first: nothing older is inside
      if (t.kind !== 'expense' || t.exclude_from_budget) continue;
      if (ev.categoryId && !(t.category_id && family.has(t.category_id))) continue;
      out.push(t);
      if (out.length === 5) break;
    }
    return out;
  }, [txns, dateOf, catRows, ev.categoryId, period]);
  if (!rows.length) return null;
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return (
    <section aria-label="Spending in this budget">
      <h3 className="eyebrow mb-2 px-4">Latest spending</h3>
      <div className="card px-1 py-1">
        {rows.map((t) => (
          <TxnRow key={t.id} txn={t} category={t.category_id ? cats.get(t.category_id) : undefined} account={t.account_id ? byId.get(t.account_id) : undefined} meta={fmtRelativeDay(dateOf.get(t.id)!, today)} />
        ))}
      </div>
    </section>
  );
}
