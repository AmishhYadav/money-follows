// Spending by category as a donut with its rows underneath: the root of Insights and the first level
// of the category report share it. The centre shows the total, or the slice being scrubbed.

import { useState } from 'react';
import { MIN_NOTABLE_CHANGE, type CategorySlice, type CategorySpend, type PeriodComparison } from '@core/reports.ts';
import { useMoneyText } from '@/ui/Amount';
import { ChartFrame, Donut, tableFrom, type DonutSlice } from '@/ui/charts';
import { Whole } from '@/features/budgets/parts';
import { SliceRows, Thin, sharePct } from './parts';
import { useSay } from './data';

export function SpendDonut({
  spend,
  usual,
  totalLabel,
  emptyText,
  limit,
  onOpen,
  rowTo,
}: {
  spend: CategorySpend;
  /** The comparison with usual for the same period, if it is worth saying. */
  usual?: PeriodComparison | null;
  /** Under the total in the hole ("Spent"). */
  totalLabel: string;
  emptyText: string;
  limit?: number;
  onOpen?: (s: CategorySlice) => void;
  rowTo?: (s: CategorySlice) => string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const money = useMoneyText();
  const say = useSay();
  const slices = spend.slices;
  const idx = active !== null && active < slices.length ? active : null;
  const shown = idx !== null ? slices[idx] : null;

  if (!slices.length) return <Thin>{emptyText}</Thin>;

  const donut: DonutSlice[] = slices.map((s) => ({ id: s.id ?? 'none', fill: s.color, value: s.amount }));
  const change = usual?.reliable ? usual.categories.find((c) => c.id === slices[0].id && Math.abs(c.delta) >= MIN_NOTABLE_CHANGE) : undefined;
  const summary = change ? `${spend.summary.replace(/\.$/, '')}, ${change.delta > 0 ? 'up' : 'down'} ${say(Math.abs(change.delta))} on your usual.` : spend.summary;

  return (
    <div>
      <ChartFrame
        summary={summary}
        table={tableFrom(
          'Spending by category',
          [
            { label: 'Category', value: (s: CategorySlice) => s.name },
            { label: 'Spent', value: (s) => money(s.amount) },
            { label: 'Share', value: (s) => sharePct(s.share) },
          ],
          slices,
        )}
      >
        <Donut slices={donut} active={idx} onActive={setActive}>
          {shown ? (
            <>
              <p className="truncate text-footnote text-ink-2">{shown.name}</p>
              <Whole value={shown.amount} size="title" kind="neutral" context={`${shown.name}, ${sharePct(shown.share)}`} />
              <p className="text-footnote text-ink-2">{sharePct(shown.share)}</p>
            </>
          ) : (
            <>
              <p className="text-footnote text-ink-2">{totalLabel}</p>
              <Whole value={spend.total} size="title" kind="neutral" className="!text-title2" context={totalLabel.toLowerCase()} />
            </>
          )}
        </Donut>
      </ChartFrame>
      <div className="mt-4">
        <SliceRows slices={slices} active={idx} onActive={setActive} onOpen={onOpen} rowTo={rowTo} limit={limit} />
      </div>
    </div>
  );
}
