// Home: how this month is going at a glance. The hero answers "am I OK?" (spent against the
// budget, pacing, safe to spend today); below it, what's coming (bills), where the money is
// (accounts, net worth), people, goals and the latest activity. Everything is one tap from detail.

import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CaretRight, CheckCircle, Eye, EyeSlash, GearSix, Tray, Warning, WarningCircle } from '@phosphor-icons/react';
import { fmtRelativeDay, fmtTime, plural } from '@core/format.ts';
import { localMinutesOf } from '@core/dates.ts';
import { useAccounts, useCategoryMap, useGoals, useLedger, useMoneyFormat, usePeriod, useTable, useTimeZone, useToday } from '@/data/hooks';
import { setPrefs, usePrefs } from '@/lib/prefs';
import { haptic } from '@/lib/haptics';
import { Screen } from '@/ui/Screen';
import { Amount } from '@/ui/Amount';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { ProgressBar } from '@/ui/Progress';
import { TxnRow } from '@/ui/TxnRow';
import { LiquidFill } from '@/ui/fx/LiquidFill';
import { IconButton } from '@/ui/Button';
import { useMonthView, useNetWorth, useOwed, useUpcoming, type PaceStatus } from './derive';

const STATUS: Record<Exclude<PaceStatus, 'none'>, { word: string; icon: typeof CheckCircle; cls: string }> = {
  under: { word: 'Under plan', icon: CheckCircle, cls: 'text-good' },
  close: { word: 'Ahead of plan', icon: WarningCircle, cls: 'text-warn' },
  over: { word: 'Over budget', icon: Warning, cls: 'text-bad' },
};

export function HomeScreen() {
  const period = usePeriod();
  const month = useMonthView(period);
  const hidden = usePrefs((s) => s.hideAmounts);
  const today = useToday();
  const monthName = new Date(`${period.month}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });

  return (
    <Screen
      title={monthName}
      backTitle="Home"
      ambient
      subtitle={`${plural(month.daysLeft, 'day')} left`}
      trailing={
        <>
          <IconButton
            label={hidden ? 'Show amounts' : 'Hide amounts'}
            onClick={() => {
              haptic();
              setPrefs({ hideAmounts: !hidden });
            }}
          >
            {hidden ? <EyeSlash size={22} /> : <Eye size={22} />}
          </IconButton>
          <Link to="/settings" aria-label="Settings" className="pressable grid size-11 place-items-center rounded-full text-ink hover:bg-press">
            <GearSix size={22} aria-hidden />
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-4">
          <MonthHero month={month} />
          <InboxNudge />
          <Upcoming today={today} />
          <PeopleCard />
        </div>
        <div className="flex flex-col gap-4">
          <AccountsStrip />
          <Goals />
          <Recent />
        </div>
      </div>
    </Screen>
  );
}

function MonthHero({ month }: { month: ReturnType<typeof useMonthView> }) {
  const cats = useCategoryMap();
  const top = month.topCategory ? cats.get(month.topCategory.id) : undefined;
  const st = month.status === 'none' ? null : STATUS[month.status];
  return (
    <section className="hero p-5" aria-label="This month">
      <p className="text-subhead font-medium text-ink-2">Spent this month</p>
      <div data-fly="home-total" className="mt-1 origin-left">
        <Amount value={month.spent} size="hero" roll fraction="never" kind="neutral" context="spent this month" />
      </div>
      {month.limit ? (
        <>
          <p className="mt-0.5 text-subhead text-ink-2">
            of <Amount value={month.limit} size="inherit" fraction="never" tone={false} /> budget
          </p>
          <ProgressBar
            className="mt-4"
            value={month.spent / month.limit}
            pace={month.elapsed}
            tone={month.status === 'over' ? 'bad' : month.status === 'close' ? 'warn' : 'tint'}
            label="Monthly budget used"
          />
          {st ? (
            <p className="mt-3 flex items-center gap-1.5 text-subhead">
              <st.icon size={18} weight="fill" className={st.cls} aria-hidden />
              <span className={`font-semibold ${st.cls}`}>{st.word}</span>
              <span className="text-ink-2">
                ·{' '}
                {month.status === 'over' ? (
                  <>
                    <Amount value={month.spent - month.limit} size="inherit" fraction="never" tone={false} /> over
                  </>
                ) : (
                  <>
                    <Amount value={Math.abs(month.vsPlan)} size="inherit" fraction="never" tone={false} /> {month.vsPlan >= 0 ? 'below' : 'above'} pace
                  </>
                )}
              </span>
            </p>
          ) : null}
          <div className="mt-4 flex items-end justify-between gap-3 border-t-[0.5px] border-hairline pt-4">
            <div>
              <p className="text-subhead font-medium text-ink-2">Safe to spend today</p>
              <Amount value={month.safeToday ?? 0} size="title" fraction="never" kind="neutral" className="mt-0.5 !text-title1" />
            </div>
            <p className="max-w-[16ch] text-right text-footnote text-ink-2">
              after <Amount value={month.billsLeft} size="inherit" fraction="never" tone={false} /> of bills still due
            </p>
          </div>
        </>
      ) : (
        <Link to="/plan" className="mt-4 flex items-center justify-between rounded-[14px] bg-tint-soft px-4 py-3 text-callout font-semibold text-tint">
          Set a monthly budget
          <CaretRight size={16} weight="bold" aria-hidden />
        </Link>
      )}
      {top && month.topCategory ? (
        <p className="mt-4 flex items-center gap-2 text-footnote text-ink-2">
          <CategoryIcon icon={top.icon} color={top.color} size="xs" />
          <span>
            Most went to <span className="font-medium text-ink">{top.name}</span>:{' '}
            <Amount value={month.topCategory.amount} size="inherit" fraction="never" tone={false} />
          </span>
        </p>
      ) : null}
    </section>
  );
}

function InboxNudge() {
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

function CardTitle({ children, to, more = 'See all' }: { children: ReactNode; to?: string; more?: string }) {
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

function Upcoming({ today }: { today: string }) {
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

function PeopleCard() {
  const { owedToMe, iOwe } = useOwed();
  if (!owedToMe && !iOwe) return null;
  return (
    <Link to="/people" className="card pressable grid grid-cols-2 divide-x-[0.5px] divide-hairline py-4" aria-label="People balances">
      <span className="px-4">
        <span className="block text-subhead text-ink-2">You're owed</span>
        <Amount value={owedToMe} size="title" fraction="never" kind="neutral" className="text-income" />
      </span>
      <span className="px-4">
        <span className="block text-subhead text-ink-2">You owe</span>
        <Amount value={iOwe} size="title" fraction="never" kind="neutral" />
      </span>
    </Link>
  );
}

function AccountsStrip() {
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
          <Amount value={net} size="title" fraction="never" kind="neutral" className="mt-1" />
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
              <Amount value={card ? -bal : bal} currency={a.currency} size="title" fraction="never" kind="neutral" className="mt-1" />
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

function Goals() {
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
                    <Amount value={have} size="inherit" fraction="never" tone={false} /> of <Amount value={g.target} size="inherit" fraction="never" tone={false} />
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

function Recent() {
  const { txns, dateOf } = useLedger();
  const cats = useCategoryMap();
  const accounts = useTable('accounts');
  const tz = useTimeZone();
  const today = useToday();
  const recent = txns.slice(0, 6);
  return (
    <section className="card pb-2" aria-label="Recent activity" data-fly="home-recent">
      <CardTitle to="/activity">Recent</CardTitle>
      {recent.length === 0 ? (
        <p className="px-4 pt-1 pb-3 text-subhead text-ink-2">Nothing logged yet. Tap + to add your first expense.</p>
      ) : (
        <div className="px-1">
          {recent.map((t) => {
            const d = dateOf.get(t.id)!;
            const mins = localMinutesOf(t.occurred_at, tz);
            const hh = String(Math.floor(mins / 60)).padStart(2, '0');
            const mm = String(mins % 60).padStart(2, '0');
            return (
              <TxnRow
                key={t.id}
                txn={t}
                category={t.category_id ? cats.get(t.category_id) : undefined}
                account={t.account_id ? accounts[t.account_id] : undefined}
                meta={`${fmtRelativeDay(d, today)} · ${fmtTime(`${hh}:${mm}`)}`}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
