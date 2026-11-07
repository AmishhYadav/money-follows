// The review inbox: everything that landed without you typing it (SMS, Claude, imports, recurring
// bills) waits here. Each one can be accepted, fixed or deleted; "Accept all" shows what it will
// accept first. These rows already count in your totals; accepting confirms them.

import { useMemo, useState } from 'react';
import { CaretDown, Check, Tray } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import { groupByDay, totalsOf } from '@core/search.ts';
import type { Transaction } from '@core/types.ts';
import { useCategoryMap, useLedger, useTable, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Screen } from '@/ui/Screen';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { CategorySheet } from '@/features/quickadd/CategoryPicker';
import { openQuickAdd } from '@/features/quickadd/store';
import { acceptReview, bulkSetCategory, deleteTransaction, reviewItems, sourceLabel, undoDelete } from './data';
import { dayLabel } from './ActivityFeed';
import { kindOf, rowTitle } from './TransactionRow';

export function InboxScreen() {
  const { txns, dateOf, lines, isExpenseCategory } = useLedger();
  const today = useToday();
  const cats = useCategoryMap();
  const accounts = useTable('accounts');
  const items = useMemo(() => reviewItems(txns), [txns]);
  const [pick, setPick] = useState<Transaction | null>(null);
  const [preview, setPreview] = useState(false);
  const totals = useMemo(() => totalsOf(groupByDay(items, (t) => dateOf.get(t.id)!, lines, isExpenseCategory)), [items, dateOf, lines, isExpenseCategory]);
  const uncategorised = items.filter((t) => (t.kind === 'expense' || t.kind === 'income') && !t.category_id).length;

  const accept = (t: Transaction) => {
    const r = acceptReview([t.id]);
    haptic('success');
    toast('Accepted', { tone: 'info', action: { label: 'Undo', run: r.undo } });
  };
  const remove = (t: Transaction) => {
    if (!deleteTransaction(t.id)) return;
    haptic('warning');
    toast(`Deleted ${rowTitle(t, t.category_id ? cats.get(t.category_id) : undefined)}`, { action: { label: 'Undo', run: () => undoDelete(t.id) } });
  };

  return (
    <Screen title="Review" large={false} back backTo="/activity">
      {items.length === 0 ? (
        <div className="card mt-2 px-6 py-12 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-tint-soft text-tint" aria-hidden>
            <Check size={24} weight="bold" />
          </span>
          <p className="type-display mt-4 text-title2">All caught up</p>
          <p className="mx-auto mt-1.5 max-w-[32ch] text-subhead text-ink-2">Anything added from an SMS, by Claude or from an import will wait here for a quick look.</p>
        </div>
      ) : (
        <>
          <p className="px-1 pb-3 text-subhead text-ink-2">
            {plural(items.length, 'transaction')} came in without you typing it. They already count in your totals; accept the ones that look right.
          </p>
          <ul className="flex flex-col gap-3">
            {items.map((t) => {
              const cat = t.category_id ? cats.get(t.category_id) : undefined;
              const canCategorise = t.kind === 'expense' || t.kind === 'income';
              return (
                <li key={t.id} className="card p-3" data-c={cat?.color ?? 'gray'}>
                  <div className="flex items-center gap-3">
                    <CategoryIcon icon={cat?.icon ?? 'question'} color={cat?.color} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body font-medium">{rowTitle(t, cat)}</p>
                      <p className="truncate text-footnote text-ink-2">
                        {[dayLabel(dateOf.get(t.id)!, today), t.account_id ? accounts[t.account_id]?.name : null].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <Amount value={t.amount} currency={t.currency} kind={kindOf(t)} />
                  </div>
                  <p className="mt-2 text-footnote text-ink-3">{sourceLabel(t)}</p>
                  {canCategorise ? (
                    <button
                      type="button"
                      onClick={() => setPick(t)}
                      className="mt-2 flex h-11 w-full items-center justify-between rounded-[14px] bg-surface-2 px-3.5 text-subhead active:bg-press"
                      aria-label={`Category: ${cat?.name ?? 'none'}. Change`}
                    >
                      <span className={cat ? 'font-medium' : 'text-ink-2'}>{cat?.name ?? 'Choose a category'}</span>
                      <CaretDown size={13} weight="bold" className="text-ink-3" aria-hidden />
                    </button>
                  ) : null}
                  <div className="mt-3 grid grid-cols-[1.2fr_1fr_1fr] gap-2">
                    <Button size="md" onClick={() => accept(t)}>
                      Accept
                    </Button>
                    <Button size="md" variant="gray" onClick={() => openQuickAdd({ editId: t.id })}>
                      Edit
                    </Button>
                    <Button size="md" variant="destructive-plain" onClick={() => remove(t)}>
                      Delete
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {items.length > 1 ? (
            <div className="mt-5">
              <Button block size="lg" variant="tinted" icon={<Tray size={20} weight="bold" aria-hidden />} onClick={() => setPreview(true)}>
                Accept all {items.length}
              </Button>
            </div>
          ) : null}
        </>
      )}

      <CategorySheet
        open={!!pick}
        onClose={() => setPick(null)}
        kind={pick?.kind === 'income' ? undefined : 'expense'}
        value={pick?.category_id ?? null}
        title="Category"
        onPick={(id) => {
          const c = cats.get(id);
          if (pick && c) {
            bulkSetCategory([pick.id], c);
            haptic();
          }
          setPick(null);
        }}
      />

      <Sheet
        open={preview}
        onClose={() => setPreview(false)}
        size="large"
        title="Accept all?"
        leading={<SheetButton onClick={() => setPreview(false)}>Cancel</SheetButton>}
        trailing={
          <SheetButton
            strong
            onClick={() => {
              const r = acceptReview(items.map((t) => t.id));
              setPreview(false);
              haptic('success');
              toast(`Accepted ${plural(r.changed, 'transaction')}`, { action: { label: 'Undo', run: r.undo } });
            }}
          >
            Accept {items.length}
          </SheetButton>
        }
      >
        <div className="px-4 pb-6">
          <p className="px-1 pb-3 text-subhead text-ink-2">
            {plural(items.length, 'transaction')}
            {totals.spent ? (
              <>
                {', '}
                <Amount value={totals.spent} size="inherit" tone={false} fraction="never" /> spent
              </>
            ) : null}
            {totals.income ? (
              <>
                {', '}
                <Amount value={totals.income} kind="income" size="inherit" fraction="never" /> received
              </>
            ) : null}
            . {uncategorised ? `${plural(uncategorised, 'one')} still ${uncategorised === 1 ? 'has' : 'have'} no category.` : 'Nothing is changed except the review mark.'}
          </p>
          <ul className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden">
            {items.map((t) => (
              <li key={t.id} className="flex min-h-[52px] items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">{rowTitle(t, t.category_id ? cats.get(t.category_id) : undefined)}</span>
                  <span className="block truncate text-footnote text-ink-2">{t.category_id ? cats.get(t.category_id)?.name : 'No category'}</span>
                </span>
                <Amount value={t.amount} currency={t.currency} kind={kindOf(t)} />
              </li>
            ))}
          </ul>
        </div>
      </Sheet>
    </Screen>
  );
}
