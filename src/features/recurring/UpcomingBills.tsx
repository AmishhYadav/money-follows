// Home's "Next 7 days": bills, subscriptions, EMIs and SIPs due this week, overdue ones first,
// with Mark paid on the ones due within three days. Renders nothing until there is a rule.

import { useMemo } from 'react';
import { fmtDateShort } from '@core/format.ts';
import { useBaseCurrency, useCategoryMap, useToday } from '@/data/hooks';
import { CardTitle } from '@/features/home/fallbacks';
import { Whole } from '@/features/budgets/parts';
import { OUT_KINDS, useRules, useUpcoming } from './data';
import { BillRow } from './parts';

const SHOW = 4;

export function UpcomingBills() {
  const today = useToday();
  const cats = useCategoryMap();
  const rules = useRules();
  const week = useUpcoming(7, OUT_KINDS);
  const later = useUpcoming(60, OUT_KINDS);
  const base = useBaseCurrency();
  // Money that leaves your accounts this week (trials haven't charged yet; other currencies aren't added up).
  const total = useMemo(() => week.filter((i) => i.type === 'due' && i.recurring.currency === base).reduce((s, i) => s + i.recurring.amount, 0), [week, base]);
  if (!rules.some((r) => r.status === 'active' && OUT_KINDS.includes(r.kind))) return null;
  const next = later.find((i) => i.inDays > 7);
  const extra = week.length - SHOW;

  return (
    <section className="card pb-2" aria-label="Next 7 days">
      <CardTitle to="/plan?tab=bills" more="Bills">
        Next 7 days
      </CardTitle>
      {week.length === 0 ? (
        <p className="px-4 pt-1 pb-3 text-subhead text-ink-2">
          Nothing due this week.
          {next ? (
            <>
              {' '}
              Next is {next.recurring.name} on {fmtDateShort(next.date)}.
            </>
          ) : null}
        </p>
      ) : (
        <>
          <div>
            {week.slice(0, SHOW).map((item) => (
              <BillRow key={`${item.recurring.id}:${item.date}:${item.type}`} item={item} today={today} cats={cats} action="pay" dense />
            ))}
          </div>
          <p className="px-4 pt-1.5 pb-2 text-footnote text-ink-2">
            {total > 0 ? (
              <>
                <Whole value={total} size="inherit" tone={false} className="font-medium text-ink" /> due this week
              </>
            ) : null}
            {extra > 0 ? `${total > 0 ? ' · ' : ''}${extra} more` : ''}
          </p>
        </>
      )}
    </section>
  );
}
