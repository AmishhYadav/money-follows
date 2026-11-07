// Subscriptions: what they cost together per month and per year, trials ending soon, price changes,
// and each one with its monthly cost. Cancelled ones sit at the bottom.

import { useMemo } from 'react';
import { Link } from 'react-router';
import { CaretRight, Hourglass, TrendUp } from '@phosphor-icons/react';
import { isEnded, monthlyCost, perLabel, priceChange, yearlyCost } from '@core/recurrence.ts';
import { fmtCountdown, fmtDateShort, plural } from '@core/format.ts';
import { useBaseCurrency, useCategoryMap, useToday } from '@/data/hooks';
import { Amount } from '@/ui/Amount';
import { Card } from '@/ui/Card';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Whole } from '@/features/budgets/parts';
import { useRules, useSubscriptionTotals } from './data';
import { plateOf } from './parts';

export function SubscriptionsView() {
  const today = useToday();
  const base = useBaseCurrency();
  const cats = useCategoryMap();
  const rules = useRules();
  const totals = useSubscriptionTotals();
  const subs = useMemo(() => rules.filter((r) => r.kind === 'subscription'), [rules]);
  const live = subs.filter((r) => r.status === 'active' && !isEnded(r)).sort((a, b) => monthlyCost(b) - monthlyCost(a));
  const stopped = subs.filter((r) => !(r.status === 'active' && !isEnded(r)));
  const trials = live.filter((r) => r.trial_ends_on && r.trial_ends_on >= today);

  if (!subs.length) {
    return (
      <Card>
        <p className="text-headline font-semibold">No subscriptions yet</p>
        <p className="mt-1 text-subhead text-ink-2">Add Spotify, Netflix or iCloud with the + button. Plan also suggests ones it finds in your spending.</p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <p className="text-subhead text-ink-2">Subscriptions cost you</p>
        <p className="mt-0.5 flex items-baseline gap-1">
          <Whole value={totals.monthly} size="large" kind="neutral" context="a month" />
          <span className="text-headline text-ink-2">a month</span>
        </p>
        <p className="mt-1 text-subhead text-ink-2">
          <Whole value={totals.yearly} size="inherit" tone={false} className="font-medium text-ink" /> a year across {plural(totals.count, 'subscription')}
          {live.some((r) => r.currency !== base) ? ', not counting other currencies' : ''}.
        </p>
      </Card>

      {trials.length ? (
        <section aria-label="Free trials">
          <h3 className="eyebrow mb-2 px-4">Free trials</h3>
          <div className="card-flat overflow-hidden">
            {trials.map((r) => (
              <Link key={r.id} to={`/recurring/${r.id}`} className="row flex min-h-[60px] items-center gap-3 px-4 py-2 active:bg-press">
                <span className="grid size-[30px] place-items-center rounded-full bg-warn-soft text-warn" aria-hidden>
                  <Hourglass size={16} weight="fill" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">{r.name}</span>
                  <span className="block text-footnote text-ink-2">
                    Trial ends {fmtCountdown(r.trial_ends_on!, today)}, {fmtDateShort(r.trial_ends_on!)}
                  </span>
                </span>
                <span className="text-subhead text-ink-2">
                  then <Amount value={r.amount} currency={r.currency} size="inherit" tone={false} className="font-medium text-ink" />
                  {perLabel(r)}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <section aria-label="Active subscriptions">
        <h3 className="eyebrow mb-2 px-4">Active</h3>
        <div className="card-flat overflow-hidden">
          {live.map((r) => {
            const plate = plateOf(r, cats);
            const change = priceChange(r);
            return (
              <Link key={r.id} to={`/recurring/${r.id}`} className="row group flex min-h-[64px] items-center gap-3 pl-4 transition-colors hover:bg-press/60 active:bg-press">
                <CategoryIcon icon={plate.icon} color={plate.color} size="sm" />
                <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 pr-4 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body">{r.name}</span>
                    <span className="flex flex-wrap items-center gap-x-1 text-footnote text-ink-2">
                      {change && change.delta > 0 ? (
                        <span className="flex items-center gap-1 font-medium text-warn">
                          <TrendUp size={13} weight="bold" aria-hidden /> Up {change.percent}%
                        </span>
                      ) : null}
                      {change && change.delta > 0 ? '·' : null}
                      <span>Next {fmtDateShort(r.next_due)}</span>
                    </span>
                  </span>
                  <span className="flex flex-col items-end">
                    <span>
                      <Amount value={monthlyCost(r)} currency={r.currency} fraction="never" />
                      <span className="text-footnote text-ink-2">/mo</span>
                    </span>
                    <span className="text-caption text-ink-3">
                      <Amount value={yearlyCost(r)} currency={r.currency} size="inherit" tone={false} fraction="never" />
                      /yr
                    </span>
                  </span>
                  <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
                </span>
              </Link>
            );
          })}
          {!live.length ? <p className="px-4 py-4 text-subhead text-ink-2">None running right now.</p> : null}
        </div>
      </section>

      {stopped.length ? (
        <section aria-label="Cancelled or paused">
          <h3 className="eyebrow mb-2 px-4">Cancelled or paused</h3>
          <div className="card-flat overflow-hidden">
            {stopped.map((r) => (
              <Link key={r.id} to={`/recurring/${r.id}`} className="row flex min-h-11 items-center gap-3 px-4 py-2.5 text-ink-2 active:bg-press">
                <span className="min-w-0 flex-1 truncate text-body">{r.name}</span>
                <span className="text-footnote">{r.status === 'paused' ? 'Paused' : 'Cancelled'}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
