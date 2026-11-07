// Home: how this month is going at a glance. The hero answers "am I OK?" (spent against the
// budget, where that is against the pace line, what is safe to spend today); below it, what is
// coming (bills), where the money is (accounts, net worth), people, goals and the latest activity.
// Every section other than the hero and the recent list is a slot (`homeSlots`) with Home's own
// fallback, so a provider can replace it without Home changing.

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CaretRight, Eye, EyeSlash, GearSix } from '@phosphor-icons/react';
import { fmtRelativeDay, fmtTime, plural } from '@core/format.ts';
import { localMinutesOf } from '@core/dates.ts';
import { useCategoryMap, useLedger, useMonthStart, usePeriod, useTable, useTimeZone, useToday } from '@/data/hooks';
import { setPrefs, usePrefs } from '@/lib/prefs';
import { haptic } from '@/lib/haptics';
import { Screen } from '@/ui/Screen';
import { ProgressBar } from '@/ui/Progress';
import { TransactionRow } from '@/features/activity/TransactionRow';
import { IconButton } from '@/ui/Button';
import { BudgetSheet } from '@/features/budgets/BudgetSheet';
import { useBudgetAlerts } from '@/features/budgets/alerts';
import { PeriodButtons, StatusLine, Whole, periodRange, periodTitle, toneOf, useSwipePeriods } from '@/features/budgets/parts';
import { AccountsStrip, CardTitle, Goals, InboxNudge, InsightLine, PeopleCard, Upcoming } from './fallbacks';
import { useMonthView, type MonthView } from './derive';
import { homeSlots, type HomeSlotKey } from './slots';

/** A provider's component when the slot is filled, else Home's own version. */
function Slot({ name, children }: { name: HomeSlotKey; children?: ReactNode }) {
  const Provided = homeSlots[name];
  return Provided ? <Provided /> : <>{children}</>;
}

export function HomeScreen() {
  const [offset, setOffsetRaw] = useState(0);
  // Which way the numbers slide in: from the left when going back to an earlier month.
  const dir = useRef(0);
  const setOffset = (n: number) => {
    const next = Math.min(0, n);
    if (next === offset) return;
    dir.current = next < offset ? -1 : 1;
    setOffsetRaw(next);
  };
  const period = usePeriod(offset);
  const month = useMonthView(period);
  const nudged = useBudgetAlerts(month.set, month.period);
  const hidden = usePrefs((s) => s.hideAmounts);
  const startDay = useMonthStart();
  const today = useToday();
  const [limitSheet, setLimitSheet] = useState(false);
  const range = periodRange(period, startDay);
  const thisYear = Number(today.slice(0, 4));

  return (
    <Screen
      title={periodTitle(period, thisYear)}
      backTitle="Home"
      ambient
      subtitle={month.current ? [range, `${plural(month.daysLeft, 'day')} left`].filter(Boolean).join(' · ') : (range ?? 'Closed month')}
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
          <MonthHero month={month} offset={offset} onOffset={setOffset} dir={dir.current} nudge={month.current && !!month.overall && nudged.has(month.overall.budget.id)} onSetLimit={() => setLimitSheet(true)} />
          <Slot name="inbox">
            <InboxNudge />
          </Slot>
          <Slot name="insight">
            <InsightLine month={month} />
          </Slot>
          <Slot name="bills">
            <Upcoming />
          </Slot>
          <Slot name="owed">
            <PeopleCard />
          </Slot>
        </div>
        <div className="flex flex-col gap-4">
          <Slot name="accounts">
            <AccountsStrip />
          </Slot>
          <Slot name="goals">
            <Goals />
          </Slot>
          <Recent />
        </div>
      </div>
      <BudgetSheet open={limitSheet} onClose={() => setLimitSheet(false)} target={{ kind: 'overall' }} />
    </Screen>
  );
}

function MonthHero({
  month,
  offset,
  onOffset,
  dir,
  nudge,
  onSetLimit,
}: {
  month: MonthView;
  offset: number;
  onOffset: (n: number) => void;
  dir: number;
  nudge: boolean;
  onSetLimit: () => void;
}) {
  const swipe = useSwipePeriods(offset, onOffset);
  const ev = month.overall;
  const monthName = periodTitle(month.period, Number(useToday().slice(0, 4)));
  const used = ev ? (ev.available > 0 ? month.spent / ev.available : month.spent > 0 ? 1 : 0) : 0;
  return (
    <section className="hero p-5" aria-label={month.current ? 'This month' : monthName} {...swipe}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-subhead font-medium text-ink-2">{month.current ? 'Spent this month' : `Spent in ${monthName}`}</p>
        <PeriodButtons offset={offset} onChange={onOffset} className="-my-1 -mr-1" />
      </div>
      <div key={month.period.start} className="m-period" style={{ '--m-dir': dir } as CSSProperties}>
        {/* Rounded to the nearest rupee: hiding the paise would drop them (₹2,859.79 is ₹2,860, not ₹2,859). */}
        <div data-fly={month.current ? 'home-total' : undefined} className="mt-1 origin-left">
          <Whole value={month.spent} size="hero" roll kind="neutral" context={month.current ? 'spent this month' : `spent in ${monthName}`} />
        </div>
        {ev ? (
          <>
            <p className="mt-0.5 text-subhead text-ink-2">
              of <Whole value={month.limit ?? 0} size="inherit" tone={false} /> budget
              {month.carry > 0 ? (
                <>
                  {' '}
                  + <Whole value={month.carry} size="inherit" tone={false} /> carried over
                </>
              ) : month.carry < 0 ? (
                <>
                  {' '}
                  − <Whole value={-month.carry} size="inherit" tone={false} /> from last time
                </>
              ) : null}
            </p>
            <div className={`mt-4 ${nudge ? 'm-nudge' : ''}`}>
              <ProgressBar value={used} pace={month.current ? month.elapsed : undefined} tone={toneOf(ev.status)} label="Monthly budget used" />
            </div>
            <StatusLine ev={ev} className="mt-3" />
            {month.current && month.safeToday !== null ? (
              <div className="mt-4 flex flex-wrap items-end justify-between gap-x-3 gap-y-1 border-t-[0.5px] border-hairline pt-4">
                <div>
                  <p className="text-subhead font-medium text-ink-2">Safe to spend today</p>
                  <Whole value={month.safeToday} size="title" kind="neutral" className="mt-0.5 !text-title1" context="safe to spend today" />
                </div>
                <p className="ml-auto max-w-[16ch] text-right text-footnote text-ink-2">
                  {month.billsLeft > 0 ? (
                    <>
                      after <Whole value={month.billsLeft} size="inherit" tone={false} /> of bills still due
                    </>
                  ) : (
                    <>{plural(month.daysLeft, 'day')} left</>
                  )}
                </p>
              </div>
            ) : null}
            {month.forecast && month.forecast.overBy !== null ? (
              <p className="mt-3 text-footnote text-ink-2">
                At this pace you'll end{' '}
                <Whole value={Math.abs(month.forecast.overBy)} size="inherit" tone={false} />{' '}
                {month.forecast.overBy > 0 ? 'over' : 'under'}, near{' '}
                <Whole value={month.forecast.projected} size="inherit" tone={false} />.
              </p>
            ) : null}
          </>
        ) : month.current ? (
          <button
            type="button"
            onClick={onSetLimit}
            className="pressable mt-4 flex w-full items-center justify-between rounded-[14px] bg-tint-soft px-4 py-3 text-left text-callout font-semibold text-tint"
          >
            <span>
              Set a monthly limit
              <span className="block text-footnote font-normal text-ink-2">Then Home can show what's safe to spend today.</span>
            </span>
            <CaretRight size={16} weight="bold" aria-hidden />
          </button>
        ) : (
          <p className="mt-1 text-subhead text-ink-2">No budget was set for this month.</p>
        )}
      </div>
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
              <TransactionRow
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
