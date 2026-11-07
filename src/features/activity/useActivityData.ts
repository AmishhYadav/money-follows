// What the Activity screens need beside the ledger: the lookups behind search (category, account,
// mode and people names; who shares each transaction; which have receipts) and the same maps for rows.

import { useMemo } from 'react';
import type { SearchCtx } from '@core/search.ts';
import { useBaseCurrency, useLedger, useTable, useTimeZone } from '@/data/hooks';

export function useSearchCtx(): SearchCtx {
  const tz = useTimeZone();
  const currency = useBaseCurrency();
  const { dateOf } = useLedger();
  const categoryRows = useTable('categories');
  const accountRows = useTable('accounts');
  const modeRows = useTable('payment_modes');
  const peopleRows = useTable('people');
  const shareRows = useTable('shares');
  const attachmentRows = useTable('attachments');

  const categories = useMemo(() => new Map(Object.values(categoryRows).filter((c) => !c.deleted_at).map((c) => [c.id, c])), [categoryRows]);
  const accounts = useMemo(() => new Map(Object.values(accountRows).filter((a) => !a.deleted_at).map((a) => [a.id, a])), [accountRows]);
  const modes = useMemo(() => new Map(Object.values(modeRows).filter((m) => !m.deleted_at).map((m) => [m.id, m])), [modeRows]);
  const people = useMemo(() => new Map(Object.values(peopleRows).filter((p) => !p.deleted_at).map((p) => [p.id, p])), [peopleRows]);
  const sharePeople = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const s of Object.values(shareRows)) {
      if (s.deleted_at || !s.person_id) continue;
      const list = out.get(s.transaction_id);
      if (list) list.push(s.person_id);
      else out.set(s.transaction_id, [s.person_id]);
    }
    return out;
  }, [shareRows]);
  const withReceipt = useMemo(() => new Set(Object.values(attachmentRows).filter((a) => !a.deleted_at).map((a) => a.transaction_id)), [attachmentRows]);

  return useMemo(
    () => ({ timeZone: tz, currency, categories, accounts, modes, people, sharePeople, withReceipt, dateOf }),
    [tz, currency, categories, accounts, modes, people, sharePeople, withReceipt, dateOf],
  );
}
