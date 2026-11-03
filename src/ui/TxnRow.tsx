// One transaction as a list row: the category plate, the payee (or category) with a quiet
// second line, and the amount in its direction's colour. Shared by Home, Activity, accounts,
// people and search so every list reads the same. Rows in a needs-review state carry a dot.

import { memo } from 'react';
import { Link } from 'react-router';
import { ArrowsLeftRight } from '@phosphor-icons/react';
import type { Account, Category, Transaction } from '@core/types.ts';
import { Amount, type AmountKind } from './Amount';
import { CategoryIcon } from './CategoryIcon';

export interface TxnRowProps {
  txn: Transaction;
  category?: Category;
  account?: Account;
  /** Shown on the second line (e.g. "Today · 8:40 pm" or the account). */
  meta?: string;
  /** Category-colour wash for a row that was just added. */
  fresh?: boolean;
}

const kindOf = (t: Transaction): AmountKind => (t.kind === 'income' ? 'income' : t.kind === 'transfer' ? 'transfer' : t.kind === 'adjustment' ? 'neutral' : 'expense');

export const TxnRow = memo(function TxnRow({ txn, category, account, meta, fresh }: TxnRowProps) {
  const title = txn.payee || category?.name || (txn.kind === 'transfer' ? 'Transfer' : txn.kind === 'adjustment' ? 'Balance adjustment' : 'Uncategorised');
  const second = [txn.payee && category ? category.name : null, meta ?? account?.name].filter(Boolean).join(' · ');
  const split = txn.my_share !== null && txn.my_share !== txn.amount;
  return (
    <Link
      to={`/txn/${txn.id}`}
      data-c={category?.color ?? 'gray'}
      className={`row flex min-h-[60px] items-center gap-3 rounded-[14px] px-3 py-2 transition-colors duration-150 active:bg-press ${fresh ? 'm-wash' : ''}`}
    >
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
          {txn.needs_review ? <span className="size-1.5 shrink-0 rounded-full bg-tint-fill" aria-label="Needs review" /> : null}
        </span>
        {second ? <span className="block truncate text-footnote text-ink-2">{second}</span> : null}
      </span>
      <span className="shrink-0 text-right">
        <Amount value={txn.kind === 'adjustment' ? txn.amount_base : txn.amount} currency={txn.currency} kind={kindOf(txn)} size="body" />
        {split ? (
          <span className="block text-caption text-ink-3">
            yours <Amount value={txn.my_share ?? 0} currency={txn.currency} kind="neutral" size="inherit" tone={false} />
          </span>
        ) : null}
      </span>
    </Link>
  );
});
