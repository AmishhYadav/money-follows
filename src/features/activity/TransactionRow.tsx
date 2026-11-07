// One transaction as a list row, shared by Activity, search, the inbox, Home, accounts and People:
// the category plate, the payee (or category) with a quiet second line, and the amount in its
// direction's colour (income green with "+", expenses in ink, transfers muted).
//
// The row speaks for itself to VoiceOver ("minus 240 rupees, Swiggy, Food delivery, today"). It is a
// link to /txn/:id; in selection mode it is a checkbox; a long press (touch) or right-click (Mac)
// asks for its menu; `onOpen` lets a wide screen show the inspector instead of pushing.

import { memo, type MouseEvent } from 'react';
import { Link } from 'react-router';
import { ArrowsLeftRight, Check, Clock } from '@phosphor-icons/react';
import { localMinutesOf } from '@core/dates.ts';
import { fmtTime } from '@core/format.ts';
import { spokenMoney } from '@core/money.ts';
import type { Account, Category, Transaction } from '@core/types.ts';
import { useTimeZone } from '@/data/hooks';
import { usePrefs } from '@/lib/prefs';
import { Amount, type AmountKind } from '@/ui/Amount';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { useIsFresh } from '@/features/quickadd/store';
import { useLongPress } from '@/features/quickadd/useLongPress';

export interface TransactionRowProps {
  txn: Transaction;
  category?: Category;
  account?: Account;
  /** The receiving account of a transfer. */
  toAccount?: Account;
  /** Replaces the second line (e.g. "Today · 8:40 pm"). */
  meta?: string;
  /** Add the time of day to the second line (Activity lists, where the day is in the header). */
  showTime?: boolean;
  /** The day, for VoiceOver ("today", "Mon 3 Nov"); the second line does not need it. */
  dateLabel?: string;
  /** Force the colour wash. Rows just added by Quick Add wash on their own. */
  fresh?: boolean;
  selectMode?: boolean;
  selected?: boolean;
  onToggle?: (txn: Transaction) => void;
  /** Called instead of navigating (the Mac inspector). */
  onOpen?: (txn: Transaction) => void;
  /** Long press or right-click. */
  onMenu?: (txn: Transaction) => void;
  /** Highlight the row whose detail is open beside the list. */
  current?: boolean;
}

export const kindOf = (t: Pick<Transaction, 'kind'>): AmountKind =>
  t.kind === 'income' ? 'income' : t.kind === 'transfer' ? 'transfer' : t.kind === 'adjustment' ? 'neutral' : 'expense';

export function rowTitle(t: Transaction, category?: Category): string {
  return t.payee || category?.name || (t.kind === 'transfer' ? 'Transfer' : t.kind === 'adjustment' ? 'Balance adjustment' : 'Uncategorised');
}

export const TransactionRow = memo(function TransactionRow({
  txn,
  category,
  account,
  toAccount,
  meta,
  showTime,
  dateLabel,
  fresh,
  selectMode,
  selected,
  onToggle,
  onOpen,
  onMenu,
  current,
}: TransactionRowProps) {
  const tz = useTimeZone();
  const hidden = usePrefs((s) => s.hideAmounts);
  const washing = useIsFresh(txn.id);
  const { swallowClick, ...press } = useLongPress(() => onMenu?.(txn));
  const title = rowTitle(txn, category);
  const mins = showTime ? localMinutesOf(txn.occurred_at, tz) : 0;
  const time = showTime ? fmtTime(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`) : null;
  const where = txn.kind === 'transfer' ? [account?.name, toAccount?.name].filter(Boolean).join(' to ') : account?.name;
  const second = meta ?? [txn.payee && category ? category.name : null, where].filter(Boolean).join(' · ');
  const split = txn.my_share !== null && txn.my_share !== txn.amount;
  const amount = txn.kind === 'adjustment' ? txn.amount_base : txn.amount;
  const kind = kindOf(txn);

  const label = [
    hidden ? 'Amount hidden' : `${txn.kind === 'income' ? 'plus ' : txn.kind === 'adjustment' ? '' : txn.kind === 'expense' ? 'minus ' : ''}${spokenMoney(Math.abs(amount), txn.currency)}`,
    title,
    txn.payee && category ? category.name : null,
    dateLabel,
    txn.status === 'pending' ? 'pending' : null,
    txn.needs_review ? 'needs review' : null,
    split ? (hidden ? null : `your share ${spokenMoney(txn.my_share ?? 0, txn.currency)}`) : null,
    txn.exclude_from_budget ? 'left out of budget' : null,
    selectMode ? (selected ? 'selected' : 'not selected') : null,
  ]
    .filter(Boolean)
    .join(', ');

  const wash = fresh || washing ? 'm-wash' : '';
  const cls = `row relative flex min-h-[60px] w-full select-none items-center gap-3 rounded-[14px] px-3 py-2 text-left transition-colors duration-150 active:bg-press ${wash} ${current ? 'bg-tint-soft' : ''}`;

  const body = (
    <>
      {selectMode ? (
        <span
          aria-hidden
          className={`grid size-6 shrink-0 place-items-center rounded-full transition-colors duration-150 ${selected ? 'bg-tint-fill text-on-tint' : 'shadow-[inset_0_0_0_1.5px_var(--color-line-strong)]'}`}
        >
          {selected ? <Check size={14} weight="bold" className="m-pop" /> : null}
        </span>
      ) : null}
      {txn.kind === 'transfer' ? (
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-surface-2 text-ink-2" aria-hidden>
          <ArrowsLeftRight size={18} weight="bold" />
        </span>
      ) : (
        <CategoryIcon icon={category?.icon} color={category?.color} size="md" />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-body font-medium">{title}</span>
          {txn.needs_review ? <span className="size-1.5 shrink-0 rounded-full bg-tint-fill" aria-hidden /> : null}
        </span>
        {second || time || txn.status === 'pending' || txn.exclude_from_budget ? (
          <span className="flex items-center text-footnote text-ink-2">
            <span className="truncate">{second}</span>
            {time && !meta ? <span className="shrink-0 pl-1">{second ? '· ' : ''}{time.toLowerCase()}</span> : null}
            {txn.status === 'pending' ? (
              <span className="flex shrink-0 items-center gap-0.5 pl-1.5 font-medium text-warn">
                <Clock size={12} weight="bold" aria-hidden />
                Pending
              </span>
            ) : null}
            {txn.exclude_from_budget ? <span className="shrink-0 pl-1.5 text-ink-3">Not in budget</span> : null}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 text-right">
        <Amount value={amount} currency={txn.currency} kind={kind} size="body" />
        {split ? (
          <span className="block text-caption text-ink-3">
            yours <Amount value={txn.my_share ?? 0} currency={txn.currency} kind="neutral" size="inherit" tone={false} />
          </span>
        ) : null}
      </span>
    </>
  );

  if (selectMode) {
    return (
      <button type="button" role="checkbox" aria-checked={!!selected} aria-label={label} data-c={category?.color ?? 'gray'} className={cls} onClick={() => onToggle?.(txn)}>
        {body}
      </button>
    );
  }
  return (
    <Link
      to={`/txn/${txn.id}`}
      aria-label={label}
      data-c={category?.color ?? 'gray'}
      className={cls}
      {...press}
      onClickCapture={swallowClick}
      onClick={(e: MouseEvent) => {
        if (onOpen) {
          e.preventDefault();
          onOpen(txn);
        }
      }}
    >
      {body}
    </Link>
  );
});
