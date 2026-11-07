// Plan > Bills & subscriptions: what is still to pay this month, subscriptions per month, the
// next 30 days (Mark paid inline), money coming in, "Looks like a subscription" suggestions and
// every rule. The calendar and the subscriptions view live at /bills.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CalendarBlank, CaretRight, Pause, Plus, Sparkle } from '@phosphor-icons/react';
import { cadenceLabel, isEnded, monthlyCost, perLabel, KIND_LABEL, type Detected } from '@core/recurrence.ts';
import { fmtDateShort, fmtMonthKey, plural } from '@core/format.ts';
import type { Recurring } from '@core/types.ts';
import { useBaseCurrency, useCategoryMap, usePeriod, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { toast } from '@/ui/Toast';
import { Whole } from '@/features/budgets/parts';
import { adoptDetected, dismissDetected, OUT_KINDS, useDetected, useObligations, useRules, useSubscriptionTotals, useUpcoming } from './data';
import { BillRow, plateOf } from './parts';
import { RecurringSheet } from './RecurringSheet';

const INCOME: readonly Recurring['kind'][] = ['income'];

export function BillsPanel() {
  const today = useToday();
  const period = usePeriod();
  const cats = useCategoryMap();
  const rules = useRules();
  const reserved = useObligations(period);
  const subs = useSubscriptionTotals();
  const soon = useUpcoming(30, OUT_KINDS);
  const incoming = useUpcoming(30, INCOME);
  const detected = useDetected();
  const [adding, setAdding] = useState(false);

  if (!rules.length && !detected.length) return <Empty onAdd={() => setAdding(true)} adding={adding} onClose={() => setAdding(false)} />;

  return (
    <div className="flex flex-col gap-4">
      <Summary reserved={reserved} month={period.month} subs={subs} thisYear={Number(today.slice(0, 4))} />

      <div className="flex flex-wrap gap-2 px-1">
        <Button variant="tinted" size="md" icon={<Plus size={17} weight="bold" aria-hidden />} onClick={() => setAdding(true)}>
          Add recurring
        </Button>
        <Link to="/bills" className="pressable relative inline-flex h-11 items-center gap-1.5 rounded-full bg-surface-2 px-5 text-callout font-medium text-ink" onClick={() => (document.documentElement.dataset.nav = 'push')}>
          <CalendarBlank size={17} weight="bold" aria-hidden />
          Calendar
        </Link>
      </div>

      {detected.length ? <Suggestions list={detected.slice(0, 2)} more={detected.length - 2} /> : null}

      <section aria-label="Next 30 days">
        <h3 className="eyebrow mb-2 px-4">Next 30 days</h3>
        <div className="card-flat overflow-hidden">
          {soon.length ? (
            soon.map((item) => <BillRow key={`${item.recurring.id}:${item.date}:${item.type}`} item={item} today={today} cats={cats} action="pay" />)
          ) : (
            <p className="px-4 py-4 text-subhead text-ink-2">Nothing to pay in the next 30 days.</p>
          )}
        </div>
      </section>

      {incoming.length ? (
        <section aria-label="Coming in">
          <h3 className="eyebrow mb-2 px-4">Coming in</h3>
          <div className="card-flat overflow-hidden">
            {incoming.map((item) => (
              <BillRow key={`${item.recurring.id}:${item.date}`} item={item} today={today} cats={cats} action="pay" />
            ))}
          </div>
        </section>
      ) : null}

      <AllRules rules={rules} />
      <RecurringSheet open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function Summary({ reserved, month, subs, thisYear }: { reserved: number; month: string; subs: { count: number; monthly: number; yearly: number }; thisYear: number }) {
  return (
    <div className="card grid grid-cols-2 divide-x-[0.5px] divide-hairline py-4">
      <div className="px-4">
        <p className="text-subhead text-ink-2">Still to pay in {fmtMonthKey(month, thisYear)}</p>
        <Whole value={reserved} size="title" kind="neutral" context={`still to pay in ${fmtMonthKey(month)}`} className="mt-0.5 block" />
        <p className="mt-0.5 text-footnote text-ink-2">Kept out of safe to spend</p>
      </div>
      <Link to="/bills?view=subscriptions" className="pressable -my-4 block px-4 py-4" aria-label="Subscriptions" onClick={() => (document.documentElement.dataset.nav = 'push')}>
        <p className="flex items-center justify-between text-subhead text-ink-2">
          Subscriptions
          <CaretRight size={13} weight="bold" className="text-ink-3" aria-hidden />
        </p>
        <span className="mt-0.5 flex items-baseline gap-0.5">
          <Whole value={subs.monthly} size="title" kind="neutral" context="a month on subscriptions" />
          <span className="text-subhead text-ink-2">/mo</span>
        </span>
        <p className="mt-0.5 text-footnote text-ink-2">
          {subs.count ? (
            <>
              {plural(subs.count, 'subscription')} · <Whole value={subs.yearly} size="inherit" tone={false} compact />
              /yr
            </>
          ) : (
            'None yet'
          )}
        </p>
      </Link>
    </div>
  );
}

function Suggestions({ list, more }: { list: Detected[]; more: number }) {
  const money = useMoneyText();
  const base = useBaseCurrency();
  const today = useToday();
  const cats = useCategoryMap();
  return (
    <section aria-label="Suggestions">
      <h3 className="eyebrow mb-2 flex items-center gap-1.5 px-4">
        <Sparkle size={13} weight="fill" aria-hidden />
        Found in your spending
      </h3>
      <ul className="flex flex-col gap-2">
        {list.map((d) => {
          const plate = plateOf({ kind: d.kind, category_id: d.category_id }, cats);
          const rule = { freq: d.freq, interval: d.interval };
          return (
            <li key={d.key} className="card flex flex-col gap-3 p-4">
              <div className="flex items-start gap-3">
                <CategoryIcon icon={plate.icon} color={plate.color} size="md" />
                <div className="min-w-0 flex-1">
                  <p className="text-body">
                    Looks like {d.kind === 'income' ? 'regular income' : `a ${KIND_LABEL[d.kind].toLowerCase()}`}: <span className="font-semibold">{d.name}</span>{' '}
                    <span className="num-money font-semibold">
                      {money(d.amount)}
                      {perLabel(rule)}
                    </span>
                  </p>
                  <p className="mt-0.5 text-footnote text-ink-2">
                    {plural(d.count, 'payment')}, {cadenceLabel({ ...rule, day_rule: 'same' }).toLowerCase()}. Next around {fmtDateShort(d.next)}.
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    const res = adoptDetected(d, base, today);
                    haptic('success');
                    toast(`Added ${d.name}. Its past payments are linked.`, { action: { label: 'Undo', run: res.undo } });
                  }}
                >
                  Add as recurring
                </Button>
                <Button
                  size="sm"
                  variant="plain"
                  onClick={() => {
                    const undo = dismissDetected(d.key);
                    toast(`Won't suggest ${d.name} again.`, { tone: 'info', action: { label: 'Undo', run: undo } });
                  }}
                >
                  Not recurring
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {more > 0 ? <p className="mt-2 px-4 text-footnote text-ink-2">{plural(more, 'more suggestion')} after these.</p> : null}
    </section>
  );
}

function AllRules({ rules }: { rules: Recurring[] }) {
  const cats = useCategoryMap();
  const ordered = useMemo(() => {
    const rank = (r: Recurring) => (r.status === 'active' && !isEnded(r) ? 0 : r.status === 'paused' ? 1 : 2);
    return [...rules].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [rules]);
  if (!ordered.length) return null;
  return (
    <section aria-label="All recurring">
      <h3 className="eyebrow mb-2 px-4">All recurring</h3>
      <div className="card-flat overflow-hidden">
        {ordered.map((r) => {
          const plate = plateOf(r, cats);
          const stopped = r.status !== 'active' || isEnded(r);
          const word = r.status === 'paused' ? 'Paused' : isEnded(r) ? 'Ended' : r.status === 'cancelled' ? 'Cancelled' : null;
          return (
            <Link
              key={r.id}
              to={`/recurring/${r.id}`}
              onClick={() => (document.documentElement.dataset.nav = 'push')}
              className="row group flex min-h-[60px] items-center gap-3 px-4 transition-colors hover:bg-press/60 active:bg-press"
            >
              <span className={stopped ? 'opacity-50' : ''}>
                <CategoryIcon icon={plate.icon} color={plate.color} size="sm" />
              </span>
              <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">{r.name}</span>
                  <span className="flex items-center gap-1 text-footnote text-ink-2">
                    {word ? (
                      <>
                        {r.status === 'paused' ? <Pause size={12} weight="fill" aria-hidden /> : null}
                        <span className="font-medium">{word}</span> ·{' '}
                      </>
                    ) : null}
                    {cadenceLabel(r)}
                    {!stopped ? ` · next ${fmtDateShort(r.next_due)}` : ''}
                  </span>
                </span>
                <span className="flex flex-col items-end">
                  <Amount value={r.amount} currency={r.currency} kind={r.kind === 'income' ? 'income' : 'expense'} />
                  {r.freq !== 'monthly' || r.interval !== 1 ? (
                    <span className="text-caption text-ink-3">
                      <Amount value={monthlyCost(r)} currency={r.currency} size="inherit" tone={false} fraction="never" />
                      /mo
                    </span>
                  ) : null}
                </span>
                <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function Empty({ onAdd, adding, onClose }: { onAdd: () => void; adding: boolean; onClose: () => void }) {
  return (
    <div className="card flex flex-col items-start gap-3 p-5">
      <CategoryIcon icon="receipt" color="orange" size="lg" />
      <div>
        <p className="type-display text-title3">No bills or subscriptions yet</p>
        <p className="mt-1 text-subhead text-ink-2">Add rent, a phone plan or Spotify. Home then keeps their money out of what's safe to spend, and reminds you before each one.</p>
      </div>
      <Button icon={<Plus size={17} weight="bold" aria-hidden />} onClick={onAdd}>
        Add recurring
      </Button>
      <RecurringSheet open={adding} onClose={onClose} />
    </div>
  );
}
