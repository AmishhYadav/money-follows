// Home's own versions of the sections that other areas provide through `homeSlots`. Each stays
// until its provider lands (accounts B, owed D, bills and goals E, insight F, inbox A); a filled
// slot replaces it, so none of them needs to be perfect, only calm and correct.

import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CaretRight, Tray } from '@phosphor-icons/react';
import { fmtRelativeDay, plural } from '@core/format.ts';
import { useAccounts, useCategoryMap, useGoals, useLedger, useMoneyFormat, useTable, useToday } from '@/data/hooks';
import { Amount } from '@/ui/Amount';
import { Whole } from '@/features/budgets/parts';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { LiquidFill } from '@/ui/fx/LiquidFill';
import { useNetWorth, useOwed, useUpcoming, type MonthView } from './derive';

export function CardTitle({ children, to, more = 'See all' }: { children: ReactNode; to?: string; more?: string }) {
  return (
    <div className="mb-1 flex items-center justify-between px-4 pt-4">
      <h2 className="text-headline font-semibold">{children}</h2>
      {to ? (
        <Link to={to} className="-mr-2 flex h-9 items-center gap-0.5 rounded-full px-2 text-subhead font-medium text-tint">
          {more}
          <CaretRight size={13} weight="bold" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

export function InboxNudge() {
  const { txns } = useLedger();
  const count = useMemo(() => txns.reduce((n, t) => n + (t.needs_review ? 1 : 0), 0), [txns]);
  if (!count) return null;
  return (
    <Link to="/activity?inbox=1" className="card pressable flex items-center gap-3 px-4 py-3.5">
      <span className="grid size-9 place-items-center rounded-full bg-tint-soft text-tint" aria-hidden>
        <Tray size={19} weight="fill" />
      </span>
      <span className="flex-1">
        <span className="block text-body font-medium">{plural(count, 'transaction')} to review</span>
        <span className="block text-footnote text-ink-2">Added from SMS, Claude or an import</span>
      </span>
      <CaretRight size={16} weight="bold" className="text-ink-3" aria-hidden />
    </Link>
  );
}

/** One quiet sentence about the month. Insights (F) replaces it with something sharper. */
export function InsightLine({ month }: { month: MonthView }) {
  const cats = useCategoryMap();
  const top = month.topCategory ? cats.get(month.topCategory.id) : undefined;
  if (!top || !month.topCategory) return null;
  return (
    <p className="flex items-center gap-2 px-1 text-subhead text-ink-2">
      <CategoryIcon icon={top.icon} color={top.color} size="xs" />
      <span>
        Most went to <span className="font-medium text-ink">{top.name}</span>:{' '}
        <Whole value={month.topCategory.amount} size="inherit" tone={false} />
      </span>
    </p>
  );
}

export function Upcoming() {
  const today = useToday();
  const bills = useUpcoming(7);
  const cats = useCategoryMap();
  return (
    <section className="card pb-2" aria-label="Next 7 days">
      <CardTitle to="/plan?tab=bills" more="Bills">
        Next 7 days
      </CardTitle>
      {bills.length === 0 ? (
        <p className="px-4 pt-1 pb-3 text-subhead text-ink-2">No bills due this week.</p>
      ) : (
        <ul>
          {bills.slice(0, 4).map(({ recurring: r, due, inDays, trialEnds }) => {
            const c = r.category_id ? cats.get(r.category_id) : undefined;
            return (
              <li key={r.id} className="flex min-h-[56px] items-center gap-3 px-4 py-1.5">
                <CategoryIcon icon={c?.icon ?? 'receipt'} color={c?.color ?? 'gray'} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">{r.name}</span>
                  <span className={`block text-footnote ${inDays < 0 ? 'font-medium text-bad' : 'text-ink-2'}`}>
                    {trialEnds ? `Trial ends ${fmtRelativeDay(due, today).replace(/^(Today|Tomorrow)$/, (w) => w.toLowerCase())}` : inDays < 0 ? `Overdue · ${fmtRelativeDay(due, today)}` : fmtRelativeDay(due, today)}
                  </span>
                </span>
                <Amount value={r.amount} currency={r.currency} kind="expense" />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function PeopleCard() {
  const { owedToMe, iOwe } = useOwed();
  if (!owedToMe && !iOwe) return null;
  return (
    <Link to="/people" className="card pressable grid grid-cols-2 divide-x-[0.5px] divide-hairline py-4" aria-label="People balances">
      <span className="px-4">
        <span className="block text-subhead text-ink-2">You're owed</span>
        <Whole value={owedToMe} size="title" kind="neutral" className="text-income" />
      </span>
      <span className="px-4">
        <span className="block text-subhead text-ink-2">You owe</span>
        <Whole value={iOwe} size="title" kind="neutral" />
      </span>
    </Link>
  );
}

export function AccountsStrip() {
  const fmt = useMoneyFormat();
  const accounts = useAccounts();
  const { balances } = useLedger();
  const net = useNetWorth(fmt.currency);
  return (
    <section aria-label="Accounts">
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 className="text-headline font-semibold">Accounts</h2>
        <Link to="/accounts" className="flex h-9 items-center gap-0.5 rounded-full px-1 text-subhead font-medium text-tint">
          All
          <CaretRight size={13} weight="bold" aria-hidden />
        </Link>
      </div>
      <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 lg:mx-0 lg:grid lg:grid-cols-2 lg:overflow-visible lg:px-0">
        <Link to="/accounts" data-fly="home-accounts" className="card pressable w-[44%] shrink-0 snap-start p-4 lg:w-auto">
          <span className="block text-footnote font-medium text-ink-2">Net worth</span>
          <Whole value={net} size="title" kind="neutral" className="mt-1" />
        </Link>
        {accounts.map((a) => {
          const bal = balances.get(a.id) ?? 0;
          const card = a.type === 'credit_card' && a.credit_limit;
          return (
            <Link key={a.id} to={`/accounts/${a.id}`} className="card pressable w-[44%] shrink-0 snap-start p-4 lg:w-auto">
              <span className="flex items-center gap-2">
                <CategoryIcon icon={a.icon} color={a.color} size="xs" />
                <span className="truncate text-footnote font-medium text-ink-2">{a.name}</span>
              </span>
              <Whole value={card ? -bal : bal} currency={a.currency} size="title" kind="neutral" className="mt-1" />
              {card ? (
                <span className="block text-caption text-ink-3">
                  used of <Amount value={a.credit_limit!} compact size="inherit" tone={false} />
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </section>
  );
}

export function Goals() {
  const goals = useGoals();
  const moves = useTable('goal_moves');
  const saved = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of Object.values(moves)) if (!g.deleted_at) m.set(g.goal_id, (m.get(g.goal_id) ?? 0) + g.amount);
    return m;
  }, [moves]);
  if (!goals.length) return null;
  return (
    <section className="card pb-3" aria-label="Goals">
      <CardTitle to="/plan?tab=goals">Goals</CardTitle>
      <ul className="flex flex-col">
        {goals.slice(0, 3).map((g) => {
          const have = g.starting_amount + (saved.get(g.id) ?? 0);
          const pct = g.target ? have / g.target : 0;
          return (
            <li key={g.id}>
              <Link to={`/goals/${g.id}`} className="flex items-center gap-3 px-4 py-2 active:bg-press">
                <LiquidFill value={pct} color={g.color} size={44}>
                  <span className="text-[19px] leading-none">{g.emoji ?? ''}</span>
                </LiquidFill>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">{g.name}</span>
                  <span className="block text-footnote text-ink-2">
                    <Whole value={have} size="inherit" tone={false} /> of <Whole value={g.target} size="inherit" tone={false} />
                  </span>
                </span>
                <span className="num-money text-callout font-semibold">{Math.min(100, Math.round(pct * 100))}%</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
