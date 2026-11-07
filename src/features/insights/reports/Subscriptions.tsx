// What the subscriptions add up to over a year: per plan and in all. Counted from the active
// subscriptions only (bills, EMIs and cancelled plans are not subscriptions), at their own schedule.

import { useMemo } from 'react';
import { plural } from '@core/format.ts';
import { subscriptionsPerYear } from '@core/reports.ts';
import { useCategoryMap, useTable } from '@/data/hooks';
import { Whole } from '@/features/budgets/parts';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { ProgressBar } from '@/ui/Progress';
import { useSay } from '../data';
import { Thin } from '../parts';

export function SubscriptionsReport() {
  const recurrings = useTable('recurrings');
  const cats = useCategoryMap();
  const say = useSay();
  const s = useMemo(() => subscriptionsPerYear(Object.values(recurrings), say), [recurrings, say]);
  const byId = useMemo(() => new Map(Object.values(recurrings).map((r) => [r.id, r])), [recurrings]);
  const peak = s.items[0]?.perYear ?? 1;

  return (
    <section className="hero p-5" aria-label="Subscriptions per year">
      {!s.items.length ? (
        <Thin>No active subscriptions yet. Add one under Plan and its yearly cost shows here.</Thin>
      ) : (
        <>
          <p className="text-subhead font-medium text-ink-2">{plural(s.items.length, 'subscription')} cost</p>
          <div className="mt-1">
            <Whole value={s.perYear} size="hero" kind="neutral" context="a year on subscriptions" />
          </div>
          <p className="mt-0.5 text-subhead text-ink-2">
            a year, <Whole value={s.perMonth} size="inherit" tone={false} /> a month
          </p>
          <ul className="mt-6 flex flex-col gap-4">
            {s.items.map((i) => {
              const r = byId.get(i.id);
              const c = r?.category_id ? cats.get(r.category_id) : undefined;
              return (
                <li key={i.id} data-c={c?.color ?? 'purple'}>
                  <div className="flex items-center gap-3">
                    <CategoryIcon icon={c?.icon ?? 'repeat'} color={c?.color ?? 'purple'} soft size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body">{i.name}</p>
                      <p className="text-footnote text-ink-2">
                        <Whole value={i.perMonth} size="inherit" tone={false} /> a month
                      </p>
                    </div>
                    <p className="shrink-0 text-right">
                      <Whole value={i.perYear} kind="expense" />
                      <span className="block text-footnote text-ink-2">a year</span>
                    </p>
                  </div>
                  <ProgressBar className="mt-2" height={5} value={i.perYear / peak} tone="category" label={`${i.name}, a year`} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
