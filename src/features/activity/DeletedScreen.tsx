// Recently deleted: everything you removed stays here for 30 days. Restore brings it back with
// what went with it (a transaction's split and receipts); Delete forever cannot be undone, so it asks.

import { useMemo, useState } from 'react';
import { ArrowCounterClockwise, Trash } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import { useDB } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { supabase } from '@/data/supabase';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Screen } from '@/ui/Screen';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { deletedItems, purgeItem, restoreItem, type DeletedItem } from './data';

/** Receipt files of transactions that are about to be erased (the database rows go with them). */
async function eraseReceiptFiles(items: DeletedItem[]) {
  const txnIds = new Set(items.filter((i) => i.table === 'transactions').map((i) => i.id));
  if (!txnIds.size) return;
  const paths = Object.values(useDB.getState().rows.attachments)
    .filter((a) => txnIds.has(a.transaction_id))
    .map((a) => a.path);
  if (paths.length) await supabase.storage.from('receipts').remove(paths).catch(() => undefined);
}

export function DeletedScreen() {
  // The whole row set, so a restore or a sync updates the list.
  const rows = useDB((s) => s.rows);
  const items = useMemo(() => deletedItems(rows, new Date()), [rows]);
  const [one, setOne] = useState<DeletedItem | null>(null);
  const [all, setAll] = useState(false);

  const restoreOne = (i: DeletedItem) => {
    restoreItem(i);
    haptic('success');
    toast(`Restored ${i.title}`, { tone: 'info' });
  };
  const erase = async (list: DeletedItem[]) => {
    await eraseReceiptFiles(list);
    for (const i of list) purgeItem(i);
    haptic('warning');
    toast(list.length === 1 ? `Deleted ${list[0].title} for good` : `Deleted ${plural(list.length, 'item')} for good`, { tone: 'info' });
  };

  return (
    <Screen title="Recently deleted" large={false} back backTo="/activity">
      {items.length === 0 ? (
        <div className="card mt-2 px-6 py-12 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-surface-2 text-ink-2" aria-hidden>
            <Trash size={24} weight="bold" />
          </span>
          <p className="type-display mt-4 text-title2">Nothing deleted</p>
          <p className="mx-auto mt-1.5 max-w-[32ch] text-subhead text-ink-2">When you delete something it waits here for 30 days, so a slip is never final.</p>
        </div>
      ) : (
        <>
          <p className="px-1 pb-3 text-subhead text-ink-2">Items are erased 30 days after you delete them.</p>
          <ul className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden">
            {items.map((i) => (
              <li key={`${i.table}:${i.id}`} className="flex min-h-[60px] items-center gap-3 py-2 pr-2 pl-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">{i.title}</span>
                  <span className="block text-footnote text-ink-2">
                    {[i.kindLabel, i.subtitle, i.daysLeft === 0 ? 'Erased soon' : `${plural(i.daysLeft, 'day')} left`].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {i.amount !== null ? <Amount value={i.amount} currency={i.currency ?? undefined} kind="neutral" /> : null}
                <button
                  type="button"
                  onClick={() => restoreOne(i)}
                  aria-label={`Restore ${i.title}`}
                  className="pressable relative grid size-11 shrink-0 place-items-center rounded-full text-tint hover:bg-press"
                >
                  <ArrowCounterClockwise size={21} weight="bold" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setOne(i)}
                  aria-label={`Delete ${i.title} for good`}
                  className="pressable relative grid size-11 shrink-0 place-items-center rounded-full text-bad hover:bg-press"
                >
                  <Trash size={20} weight="bold" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex justify-center">
            <Button variant="destructive-plain" onClick={() => setAll(true)}>
              Delete all {items.length} for good
            </Button>
          </div>
        </>
      )}
      <ActionSheet
        open={!!one}
        onClose={() => setOne(null)}
        title={one ? `Delete ${one.title} for good?` : undefined}
        message="This cannot be undone."
        actions={[{ label: 'Delete for good', tone: 'destructive', onSelect: () => one && void erase([one]) }]}
      />
      <ActionSheet
        open={all}
        onClose={() => setAll(false)}
        title={`Delete ${plural(items.length, 'item')} for good?`}
        message="Everything in Recently deleted is erased, receipts included. This cannot be undone."
        actions={[{ label: `Delete ${items.length} for good`, tone: 'destructive', onSelect: () => void erase(items) }]}
      />
    </Screen>
  );
}
