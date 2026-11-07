// `/bills`: the bills calendar (a month grid with a dot per payment, the chosen day's list below)
// and, as a second segment, subscriptions (`?view=subscriptions`). Paid payments show as rings,
// what's still due as filled dots in the category colour.

import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CaretLeft, CaretRight, CheckCircle, Plus } from '@phosphor-icons/react';
import { addDays, addMonths, daysInMonth, diffDays, parts, startOfMonth, startOfWeek, ymd } from '@core/dates.ts';
import { fmtDateLong, fmtMonthKey, plural } from '@core/format.ts';
import type { Transaction, Weekday } from '@core/types.ts';
import { useBaseCurrency, useCategoryMap, useLedger, useProfile, useTable, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { Screen } from '@/ui/Screen';
import { Segmented } from '@/ui/Controls';
import { Amount, useMoneyText } from '@/ui/Amount';
import { TransactionRow } from '@/features/activity/TransactionRow';
import { Whole } from '@/features/budgets/parts';
import { useDueBetween } from './data';
import { BillRow, plateOf } from './parts';
import { RecurringSheet } from './RecurringSheet';
import { SubscriptionsView } from './SubscriptionsView';

type View = 'calendar' | 'subscriptions';

export function BillsCalendar() {
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'subscriptions' ? 'subscriptions' : 'calendar';
  const [adding, setAdding] = useState(false);
  return (
    <Screen
      title="Bills"
      large={false}
      back="Plan"
      backTo="/plan?tab=bills"
      trailing={
        <button type="button" onClick={() => setAdding(true)} aria-label="Add recurring" className="relative grid size-11 place-items-center rounded-full text-tint">
          <Plus size={22} weight="bold" aria-hidden />
        </button>
      }
      toolbar={
        <Segmented<View>
          label="Bills view"
          value={view}
          onChange={(v) => setParams(v === 'calendar' ? {} : { view: v }, { replace: true })}
          options={[
            { value: 'calendar', label: 'Calendar' },
            { value: 'subscriptions', label: 'Subscriptions' },
          ]}
        />
      }
    >
      <div key={view} className="animate-[fade-in_200ms_var(--ease-out)_both]">
        {view === 'calendar' ? <Calendar /> : <SubscriptionsView />}
      </div>
      <RecurringSheet open={adding} onClose={() => setAdding(false)} />
    </Screen>
  );
}

function Calendar() {
  const today = useToday();
  const profile = useProfile();
  const base = useBaseCurrency();
  const cats = useCategoryMap();
  const money = useMoneyText();
  const accounts = useTable('accounts');
  const { txns, dateOf } = useLedger();
  const [month, setMonth] = useState(() => startOfMonth(today));
  const [picked, setPicked] = useState<string>(today);
  const end = ymd(parts(month)[0], parts(month)[1], daysInMonth(month));
  const due = useDueBetween(month, end);
  // week_start: 0 = Sunday … 6 = Saturday; core weekdays are Monday = 1 … Sunday = 7.
  const ws = (((profile?.week_start ?? 1) + 6) % 7) + 1;

  const paidByDay = useMemo(() => {
    const out = new Map<string, Transaction[]>();
    for (const t of txns) {
      const d = dateOf.get(t.id)!;
      if (d > end) continue;
      if (d < month) break; // newest first
      if (!t.recurring_id) continue;
      out.set(d, [...(out.get(d) ?? []), t]);
    }
    return out;
  }, [txns, dateOf, month, end]);

  const dueByDay = useMemo(() => {
    const out = new Map<string, typeof due>();
    for (const i of due) out.set(i.date, [...(out.get(i.date) ?? []), i]);
    return out;
  }, [due]);

  const total = due.filter((i) => i.type === 'due' && i.recurring.kind !== 'income' && i.recurring.currency === base).reduce((s, i) => s + i.recurring.amount, 0);
  const gridStart = startOfWeek(month, ws as Weekday);
  const weeks = Math.ceil((diffDays(gridStart, end) + 1) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));
  const heads = Array.from({ length: 7 }, (_, i) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(ws - 1 + i) % 7]);
  const thisYear = Number(today.slice(0, 4));
  const go = (n: number) => {
    haptic();
    const m = addMonths(month, n);
    setMonth(m);
    setPicked(m === startOfMonth(today) ? today : m);
  };

  const dayDue = dueByDay.get(picked) ?? [];
  const dayPaid = paidByDay.get(picked) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-3 pb-4">
        <div className="mb-2 flex items-center justify-between px-1">
          <div>
            <h2 className="text-headline font-semibold">{fmtMonthKey(month.slice(0, 7), thisYear)}</h2>
            <p className="text-footnote text-ink-2">
              {total > 0 ? (
                <>
                  <Whole value={total} size="inherit" tone={false} /> still to pay
                </>
              ) : (
                'Nothing left to pay'
              )}
            </p>
          </div>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => go(-1)} aria-label="Previous month" className="pressable relative grid size-9 place-items-center rounded-full bg-surface-2 before:absolute before:-inset-1">
              <CaretLeft size={16} weight="bold" aria-hidden />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Next month" className="pressable relative grid size-9 place-items-center rounded-full bg-surface-2 before:absolute before:-inset-1">
              <CaretRight size={16} weight="bold" aria-hidden />
            </button>
          </div>
        </div>
        <div role="grid" aria-label={`Payments in ${fmtMonthKey(month.slice(0, 7))}`} className="grid grid-cols-7 gap-y-1">
          {heads.map((h) => (
            <div key={h} role="columnheader" className="pb-1 text-center text-caption font-medium text-ink-3">
              {h}
            </div>
          ))}
          {days.map((d) => {
            const inMonth = d >= month && d <= end;
            const dd = dueByDay.get(d) ?? [];
            const pp = paidByDay.get(d) ?? [];
            const isToday = d === today;
            const on = d === picked;
            const count = dd.length + pp.length;
            const label = `${fmtDateLong(d)}${count ? `, ${plural(dd.length, 'payment')} due${pp.length ? `, ${pp.length} paid` : ''}` : ''}${dd.length ? `, ${money(dd.reduce((s, i) => s + i.recurring.amount, 0))}` : ''}`;
            return (
              <button
                key={d}
                type="button"
                role="gridcell"
                aria-selected={on}
                aria-label={label}
                disabled={!inMonth}
                onClick={() => {
                  haptic();
                  setPicked(d);
                }}
                className={`relative mx-auto flex h-12 w-full max-w-12 flex-col items-center justify-start gap-1 rounded-[14px] pt-1.5 transition-colors ${on ? 'bg-tint-soft' : 'active:bg-press'} ${inMonth ? '' : 'invisible'}`}
              >
                <span className={`num grid size-6 place-items-center rounded-full text-subhead ${isToday ? 'bg-tint-fill font-semibold text-on-tint' : on ? 'font-semibold text-tint' : d < today ? 'text-ink-3' : 'text-ink'}`}>{parts(d)[2]}</span>
                <span className="flex h-1.5 items-center gap-[3px]" aria-hidden>
                  {dd.slice(0, 3).map((i) => (
                    <span key={i.recurring.id + i.type} data-c={plateOf(i.recurring, cats).color} className="size-1.5 rounded-full bg-[var(--c)]" />
                  ))}
                  {pp.slice(0, Math.max(0, 3 - dd.length)).map((t) => (
                    <span key={t.id} className="size-1.5 rounded-full shadow-[inset_0_0_0_1.25px_var(--color-ink-3)]" />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 flex items-center justify-center gap-4 text-caption text-ink-2" aria-hidden>
          <span className="flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-ink-2" /> Due
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-1.5 rounded-full shadow-[inset_0_0_0_1.25px_var(--color-ink-3)]" /> Paid
          </span>
        </p>
      </div>

      <section aria-label={fmtDateLong(picked)}>
        <h3 className="eyebrow mb-2 px-4">{picked === today ? `Today, ${fmtDateLong(picked).split(', ')[1]}` : fmtDateLong(picked)}</h3>
        <div className="card-flat overflow-hidden">
          {dayDue.map((item) => (
            <BillRow key={`${item.recurring.id}:${item.type}`} item={item} today={today} cats={cats} action="pay" />
          ))}
          {dayPaid.map((t) => (
            <div key={t.id} className="relative px-1">
              <TransactionRow txn={t} category={t.category_id ? cats.get(t.category_id) : undefined} account={t.account_id ? accounts[t.account_id] : undefined} meta="Paid" />
            </div>
          ))}
          {!dayDue.length && !dayPaid.length ? <p className="px-4 py-4 text-subhead text-ink-2">Nothing due on this day.</p> : null}
        </div>
        {dayPaid.length ? (
          <p className="mt-2 flex items-center gap-1.5 px-4 text-footnote text-ink-2">
            <CheckCircle size={14} weight="fill" className="text-good" aria-hidden />
            <Amount value={dayPaid.reduce((s, t) => s + t.amount_base, 0)} size="inherit" tone={false} /> paid this day
          </p>
        ) : null}
      </section>
    </div>
  );
}
