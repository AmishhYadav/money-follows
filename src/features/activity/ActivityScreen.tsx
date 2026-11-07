// Activity: every transaction, newest first, by day. Search and filters sit above the list; rows
// swipe (duplicate, delete), long-press for a menu, and select for bulk edits. On a wide window a
// click opens the transaction in a solid inspector beside the list instead of pushing a screen.
// `?search=1` (⌘F) focuses the search box; `?inbox=1` (an older Home link) shows the review inbox.

import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CaretRight, Trash, X } from '@phosphor-icons/react';
import { useIsDesktop, useTable } from '@/data/hooks';
import { IconButton } from '@/ui/Button';
import { Screen } from '@/ui/Screen';
import { BulkBar } from './BulkBar';
import { InboxRow } from './InboxRow';
import { InboxScreen } from './InboxScreen';
import { TransactionDetail } from './TransactionScreen';
import { ActivityFeed, useSelection } from './ActivityFeed';

export function ActivityScreen() {
  const [params] = useSearchParams();
  return params.get('inbox') ? <InboxScreen /> : <ActivityMain />;
}

function ActivityMain() {
  const [params] = useSearchParams();
  const desktop = useIsDesktop();
  const rows = useTable('transactions');
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selection = useSelection();
  const open = desktop && selectedId ? rows[selectedId] : undefined;

  const list = (
    <>
      <ActivityFeed
        query={query}
        onQuery={setQuery}
        autoFocus={params.get('search') === '1'}
        selection={selection}
        currentId={open?.id}
        onOpen={(t) => setSelectedId(t.id)}
        header={
          <div className="mt-3 empty:hidden">
            <InboxRow />
          </div>
        }
      />
      <Link to="/deleted" className="pressable mx-auto mt-6 flex h-11 w-fit items-center gap-1.5 rounded-full px-4 text-subhead font-medium text-ink-2">
        <Trash size={16} weight="bold" aria-hidden />
        Recently deleted
        <CaretRight size={12} weight="bold" aria-hidden />
      </Link>
    </>
  );

  return (
    <Screen
      title="Activity"
      backTitle="Activity"
      width={desktop ? 'wide' : 'normal'}
      ambient
      trailing={
        <button type="button" onClick={() => (selection.active ? selection.clear() : selection.start())} className="pressable h-11 rounded-full px-3 text-body font-medium text-tint">
          {selection.active ? 'Done' : 'Select'}
        </button>
      }
    >
      {desktop ? (
        <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-6">
          <div>{list}</div>
          <aside aria-label="Transaction" className="sticky top-[calc(var(--nav-h)+12px)] max-h-[calc(100dvh-var(--nav-h)-24px)] overflow-y-auto rounded-[22px] pb-1">
            {open ? (
              <>
                <div className="mb-3 flex items-center justify-between px-1">
                  <h2 className="text-headline font-semibold">Details</h2>
                  <IconButton label="Close details" onClick={() => setSelectedId(null)}>
                    <X size={18} weight="bold" aria-hidden />
                  </IconButton>
                </div>
                <TransactionDetail txn={open} onGone={() => setSelectedId(null)} />
              </>
            ) : (
              <div className="card px-6 py-10 text-center">
                <p className="text-headline font-semibold">Pick a transaction</p>
                <p className="mx-auto mt-1.5 max-w-[26ch] text-subhead text-ink-2">Its details, split and receipts show here.</p>
              </div>
            )}
          </aside>
        </div>
      ) : (
        list
      )}
      {selection.active ? <BulkBar ids={selection.ids} onDone={selection.clear} /> : null}
    </Screen>
  );
}
