// The Home slot for the review inbox: one calm row when something is waiting, nothing otherwise.

import { useMemo } from 'react';
import { Link } from 'react-router';
import { CaretRight, Tray } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import { useLedger } from '@/data/hooks';

export function useInboxCount(): number {
  const { txns } = useLedger();
  return useMemo(() => txns.reduce((n, t) => n + (t.needs_review ? 1 : 0), 0), [txns]);
}

export function InboxRow() {
  const count = useInboxCount();
  if (!count) return null;
  return (
    <Link to="/inbox" className="card pressable flex items-center gap-3 px-4 py-3.5">
      <span className="grid size-9 place-items-center rounded-full bg-tint-soft text-tint" aria-hidden>
        <Tray size={19} weight="fill" />
      </span>
      <span className="flex-1">
        <span className="block text-body font-medium">{plural(count, 'transaction')} to review</span>
        <span className="block text-footnote text-ink-2">Added from SMS, Claude or an import</span>
      </span>
      <CaretRight size={16} weight="bold" className="text-ink-3" aria-hidden />
    </Link>
  );
}
