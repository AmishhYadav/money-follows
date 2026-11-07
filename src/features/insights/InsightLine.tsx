// Home's `insight` slot: one sentence about the biggest change from your usual, or nothing. It
// speaks only when the comparison is reliable and the change is worth a mention.

import { useMemo } from 'react';
import { Link } from 'react-router';
import { CaretRight } from '@phosphor-icons/react';
import { homeInsight } from '@core/reports.ts';
import { useMonthStart, usePeriod, useToday } from '@/data/hooks';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { useReportBooks } from './data';

export function InsightLine() {
  const books = useReportBooks();
  const period = usePeriod(0);
  const today = useToday();
  const startDay = useMonthStart();
  const insight = useMemo(() => homeInsight(books, period, today, startDay), [books, period, today, startDay]);
  if (!insight) return null;
  return (
    <Link to="/insights/compare" className="pressable -my-1 flex min-h-11 items-center gap-2.5 px-1 text-subhead text-ink-2">
      <CategoryIcon icon={insight.category.icon} color={insight.category.color} size="xs" soft />
      <span className="min-w-0 flex-1">{insight.text}</span>
      <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
    </Link>
  );
}
