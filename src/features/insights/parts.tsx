// Small pieces the reports share: the period bar, a window picker, an honest "not enough yet" line,
// a list of the transactions behind a number, and the category rows under a donut.

import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { fmtDateShort, plural } from '@core/format.ts';
import type { Period } from '@core/dates.ts';
import type { CategorySlice, Row } from '@core/reports.ts';
import { useCategoryMap, useMonthStart, useTable, useToday } from '@/data/hooks';
import { TransactionRow } from '@/features/activity/TransactionRow';
import { PeriodButtons, Whole, periodRange, periodTitle } from '@/features/budgets/parts';
import { PlateRow } from '@/features/accounts/PlateRow';
import { Segmented } from '@/ui/Controls';

/** The month being read, with arrows. The newest period is the current one. */
export function PeriodBar({ period, offset, onChange }: { period: Period; offset: number; onChange: (n: number) => void }) {
  const startDay = useMonthStart();
  const thisYear = Number(useToday().slice(0, 4));
  const range = periodRange(period, startDay);
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="type-display text-title2">{periodTitle(period, thisYear)}</h2>
        {range ? <p className="text-footnote text-ink-2">{range}</p> : null}
      </div>
      <PeriodButtons offset={offset} onChange={onChange} />
    </div>
  );
}

export const WINDOWS = [
  { value: '1', label: '1M', periods: 1, name: 'this month' },
  { value: '3', label: '3M', periods: 3, name: 'the last 3 months' },
  { value: '6', label: '6M', periods: 6, name: 'the last 6 months' },
  { value: '12', label: '1Y', periods: 12, name: 'the last year' },
] as const;
export type WindowId = (typeof WINDOWS)[number]['value'];

/** 1M · 3M · 6M · 1Y for reports that read a stretch of months ending now. */
export function WindowPicker({ value, onChange, label = 'Window' }: { value: WindowId; onChange: (v: WindowId) => void; label?: string }) {
  return (
    <div className="mb-4">
      <Segmented label={label} value={value} onChange={onChange} options={WINDOWS.map((w) => ({ value: w.value, label: w.label }))} />
    </div>
  );
}

/** One quiet line when there isn't enough to draw: says what is missing, with the real count. */
export function Thin({ children, to, action }: { children: ReactNode; to?: string; action?: string }) {
  return (
    <div className="rounded-[18px] bg-surface-2 px-4 py-5 text-center text-subhead text-ink-2">
      <p>{children}</p>
      {to && action ? (
        <Link to={to} className="mt-1 inline-flex h-11 items-center font-semibold text-tint">
          {action}
        </Link>
      ) : null}
    </div>
  );
}

/** A labelled figure: footnote above, amount below. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-footnote text-ink-2">{label}</p>
      <div className="mt-0.5 text-body">{children}</div>
    </div>
  );
}

/** The share as the list prints it: "34%", or "<1%". */
export const sharePct = (share: number) => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);

/** Category rows under a donut or in a drill-down. Tapping a row goes one level deeper. */
export function SliceRows({
  slices,
  active,
  onActive,
  onOpen,
  limit,
  rowTo,
}: {
  slices: CategorySlice[];
  active: number | null;
  onActive?: (i: number | null) => void;
  onOpen?: (s: CategorySlice) => void;
  limit?: number;
  /** Link instead of a callback (the Insights root opens the report). */
  rowTo?: (s: CategorySlice) => string;
}) {
  const shown = limit ? slices.slice(0, limit) : slices;
  return (
    <ul className="-mx-5">
      {shown.map((s, i) => (
        <li key={s.id ?? 'none'} onPointerEnter={(e) => e.pointerType === 'mouse' && onActive?.(i)} onPointerLeave={(e) => e.pointerType === 'mouse' && onActive?.(null)} className={active === i ? 'bg-press/60' : ''}>
          <PlateRow
            icon={s.icon}
            color={s.color}
            soft
            title={s.name}
            subtitle={`${sharePct(s.share)} · ${plural(s.count, 'transaction')}`}
            trailing={<Whole value={s.amount} kind="expense" />}
            to={rowTo ? rowTo(s) : undefined}
            onClick={!rowTo && onOpen ? () => onOpen(s) : undefined}
            chevron={Boolean(rowTo || onOpen)}
            label={`${s.name}, ${sharePct(s.share)} of spending`}
          />
        </li>
      ))}
    </ul>
  );
}

/** The transactions behind a number, newest first, with a "show more" when there are many. */
export function TxnList({ rows, shown, onMore }: { rows: Row[]; shown: number; onMore: () => void }) {
  const txns = useTable('transactions');
  const accounts = useTable('accounts');
  const cats = useCategoryMap();
  const list = useMemo(() => rows.slice(0, shown), [rows, shown]);
  if (!rows.length) return null;
  return (
    <div>
      <ul className="-mx-1">
        {list.map((r) => {
          const t = txns[r.id];
          if (!t || t.deleted_at) return null;
          return (
            <li key={r.id}>
              <TransactionRow
                txn={t}
                category={t.category_id ? cats.get(t.category_id) : undefined}
                account={t.account_id ? accounts[t.account_id] : undefined}
                meta={[fmtDateShort(r.date), t.payee && t.category_id ? cats.get(t.category_id)?.name : null].filter(Boolean).join(' · ')}
                dateLabel={fmtDateShort(r.date)}
              />
            </li>
          );
        })}
      </ul>
      {shown < rows.length ? (
        <button type="button" onClick={onMore} className="pressable mt-2 h-11 w-full rounded-full bg-surface-2 text-callout font-medium text-ink">
          Show more
        </button>
      ) : null}
    </div>
  );
}
