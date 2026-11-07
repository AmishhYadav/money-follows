// The bar that appears while rows are selected: how many, and what to do to all of them (category,
// tags, account, delete). It floats over the tab capsule as a solid card, not glass: the budget of
// real glass layers on a phone is already spent on the capsule, the + button and the nav bar.

import { useState } from 'react';
import { Hash, Tag, Trash, Wallet } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import { useTable } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { ActionSheet, Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { CategorySheet } from '@/features/quickadd/CategoryPicker';
import { AccountSheet } from '@/features/quickadd/Chips';
import { TagsField } from '@/features/quickadd/MoreFields';
import { bulkAddTags, bulkDelete, bulkSetAccount, bulkSetCategory, type BulkResult } from './data';

export function BulkBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const [open, setOpen] = useState<null | 'category' | 'tags' | 'account' | 'delete'>(null);
  const [tags, setTags] = useState<string[]>([]);
  const categories = useTable('categories');
  const accounts = useTable('accounts');
  const n = ids.length;

  const report = (what: string, r: BulkResult) => {
    const note = r.skipped ? ` ${plural(r.skipped, 'row')} left alone.` : '';
    toast(r.changed ? `${what} for ${plural(r.changed, 'transaction')}.${note}` : `Nothing to change.${note}`, {
      tone: r.changed ? 'default' : 'info',
      action: r.changed ? { label: 'Undo', run: r.undo } : undefined,
    });
    if (r.changed) haptic('success');
  };

  const actions = [
    { key: 'category' as const, label: 'Category', icon: <Tag size={22} aria-hidden /> },
    { key: 'tags' as const, label: 'Tags', icon: <Hash size={22} aria-hidden /> },
    { key: 'account' as const, label: 'Account', icon: <Wallet size={22} aria-hidden /> },
  ];

  return (
    <>
      <div
        role="toolbar"
        aria-label="Edit selected transactions"
        className="m-pop-in card fixed right-3 left-3 z-30 mx-auto flex max-w-[560px] items-center gap-1 rounded-[22px] py-1.5 pr-1.5 pl-4 shadow-[0_10px_30px_-10px_rgb(0_0_0/0.35)] lg:left-[calc(var(--page-left)+12px)]"
        style={{ bottom: 'calc(var(--sab) + var(--tabbar-h) + 24px)' }}
      >
        <p className="min-w-0 flex-1 text-subhead font-semibold" aria-live="polite">
          {n} selected
        </p>
        {actions.map((a) => (
          <button
            key={a.key}
            type="button"
            disabled={!n}
            onClick={() => {
              haptic();
              setOpen(a.key);
            }}
            className="pressable flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-[14px] px-2 text-ink disabled:opacity-35"
          >
            {a.icon}
            <span className="text-caption">{a.label}</span>
          </button>
        ))}
        <button
          type="button"
          disabled={!n}
          onClick={() => setOpen('delete')}
          className="pressable flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-[14px] px-2 text-bad disabled:opacity-35"
        >
          <Trash size={22} aria-hidden />
          <span className="text-caption">Delete</span>
        </button>
      </div>

      <CategorySheet
        open={open === 'category'}
        onClose={() => setOpen(null)}
        value={null}
        title={`Category for ${plural(n, 'transaction')}`}
        onPick={(id) => {
          const c = categories[id];
          setOpen(null);
          if (c) {
            report('Category set', bulkSetCategory(ids, c));
            onDone();
          }
        }}
      />
      <AccountSheet
        open={open === 'account'}
        onClose={() => setOpen(null)}
        title={`Account for ${plural(n, 'transaction')}`}
        onPick={(id) => {
          report(`Moved to ${accounts[id]?.name ?? 'the account'}`, bulkSetAccount(ids, id));
          onDone();
        }}
      />
      <Sheet
        open={open === 'tags'}
        onClose={() => setOpen(null)}
        title="Add tags"
        leading={<SheetButton onClick={() => setOpen(null)}>Cancel</SheetButton>}
        trailing={
          <SheetButton
            strong
            disabled={!tags.length}
            onClick={() => {
              report('Tagged', bulkAddTags(ids, tags));
              setTags([]);
              setOpen(null);
              onDone();
            }}
          >
            Add
          </SheetButton>
        }
      >
        <div className="px-4 pb-4">
          <p className="px-1 pb-2 text-subhead text-ink-2">Added to {plural(n, 'transaction')}. Tags they already have stay.</p>
          <div className="card-flat overflow-hidden">
            <TagsField value={tags} onChange={setTags} />
          </div>
        </div>
      </Sheet>
      <ActionSheet
        open={open === 'delete'}
        onClose={() => setOpen(null)}
        title={`Delete ${plural(n, 'transaction')}?`}
        message="They move to Recently deleted for 30 days, and you can undo right after."
        actions={[
          {
            label: `Delete ${n}`,
            tone: 'destructive',
            onSelect: () => {
              const r = bulkDelete(ids);
              haptic('warning');
              toast(`Deleted ${plural(r.deleted, 'transaction')}`, { action: { label: 'Undo', run: r.undo } });
              onDone();
            },
          },
        ]}
      />
    </>
  );
}

