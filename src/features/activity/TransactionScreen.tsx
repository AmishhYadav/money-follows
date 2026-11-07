// A transaction in full: what it was, where the money moved, how it was split, its receipts, and
// the things you can do (edit, duplicate, delete). `/txn/:id` is the screen; on a wide window
// Activity shows the same body in a solid inspector beside the list (TransactionDetail).

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { Camera, CheckCircle, Clock, Copy, PencilSimple, Trash, X } from '@phosphor-icons/react';
import { fmtDateLong, fmtDateShort, fmtTime } from '@core/format.ts';
import { localDateOf, localMinutesOf } from '@core/dates.ts';
import type { Attachment, Transaction } from '@core/types.ts';
import { useBaseCurrency, useCategoryMap, useTable, useTimeZone } from '@/data/hooks';
import { restore } from '@/data/store';
import { useBack } from '@/lib/nav';
import { haptic } from '@/lib/haptics';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { openQuickAdd } from '@/features/quickadd/store';
import { attachReceipt, receiptUrl, removeReceipt, usePendingReceipts } from '@/features/quickadd/receipts';
import { acceptReview, deleteTransaction, duplicatePrefill, isEditable, sourceLabel, undoDelete } from './data';
import { kindOf, rowTitle } from './TransactionRow';

export function TransactionScreen() {
  const { id = '' } = useParams();
  const rows = useTable('transactions');
  const goBack = useBack('/activity');
  const txn = rows[id];
  return (
    <Screen
      title="Transaction"
      large={false}
      back
      backTo="/activity"
      trailing={
        txn && !txn.deleted_at && isEditable(txn) ? (
          <button type="button" onClick={() => openQuickAdd({ editId: txn.id })} className="pressable h-11 rounded-full px-3 text-body font-medium text-tint">
            Edit
          </button>
        ) : null
      }
    >
      {txn ? (
        <TransactionDetail txn={txn} onGone={goBack} />
      ) : (
        <div className="card mt-2 px-6 py-10 text-center">
          <p className="text-headline font-semibold">This transaction isn't here</p>
          <p className="mx-auto mt-1.5 max-w-[30ch] text-subhead text-ink-2">It may have been deleted for good on another device.</p>
          <Button className="mt-5" variant="gray" onClick={goBack}>
            Go back
          </Button>
        </div>
      )}
    </Screen>
  );
}

/** The detail body, without a screen around it. `onGone` runs after a delete (go back, or close the inspector). */
export function TransactionDetail({ txn, onGone }: { txn: Transaction; onGone: () => void }) {
  const tz = useTimeZone();
  const base = useBaseCurrency();
  const cats = useCategoryMap();
  const accounts = useTable('accounts');
  const modes = useTable('payment_modes');
  const people = useTable('people');
  const groups = useTable('groups');
  const goals = useTable('goals');
  const recurrings = useTable('recurrings');
  const shareRows = useTable('shares');
  const lineRows = useTable('transaction_lines');
  const attachmentRows = useTable('attachments');

  const category = txn.category_id ? cats.get(txn.category_id) : undefined;
  const date = localDateOf(txn.occurred_at, tz);
  const mins = localMinutesOf(txn.occurred_at, tz);
  const time = fmtTime(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
  const shares = Object.values(shareRows).filter((s) => !s.deleted_at && s.transaction_id === txn.id);
  const lines = Object.values(lineRows).filter((l) => !l.deleted_at && l.transaction_id === txn.id).sort((a, b) => a.position - b.position);
  const receipts = Object.values(attachmentRows).filter((a) => !a.deleted_at && a.transaction_id === txn.id);
  const split = txn.my_share !== null && txn.my_share !== txn.amount;
  const deleted = !!txn.deleted_at;
  const payer = txn.paid_by_person_id ? people[txn.paid_by_person_id] : undefined;
  const group = txn.group_id ? groups[txn.group_id] : undefined;
  const goal = txn.goal_id ? goals[txn.goal_id] : undefined;
  const recurring = txn.recurring_id ? recurrings[txn.recurring_id] : undefined;
  const title = rowTitle(txn, category);

  const remove = () => {
    if (!deleteTransaction(txn.id)) return;
    haptic('warning');
    toast(`Deleted ${title}`, { action: { label: 'Undo', run: () => undoDelete(txn.id) } });
    onGone();
  };

  return (
    <div className="flex flex-col gap-4" data-c={category?.color ?? 'gray'}>
      {deleted ? (
        <section className="card flex items-center gap-3 px-4 py-3.5" role="status">
          <Trash size={20} weight="bold" className="shrink-0 text-ink-2" aria-hidden />
          <p className="flex-1 text-subhead">This transaction is in Recently deleted.</p>
          <Button size="sm" variant="tinted" onClick={() => restore('transactions', txn.id)}>
            Restore
          </Button>
        </section>
      ) : null}

      {txn.needs_review && !deleted ? (
        <section className="flex items-center gap-3 rounded-[22px] bg-tint-soft px-4 py-3.5" role="status">
          <div className="min-w-0 flex-1">
            <p className="text-subhead font-semibold">Needs your review</p>
            <p className="text-footnote text-ink-2">{sourceLabel(txn)}. Check it, then accept.</p>
          </div>
          <Button
            size="sm"
            onClick={() => {
              acceptReview([txn.id]);
              haptic('success');
              toast('Accepted', { tone: 'info' });
            }}
          >
            Accept
          </Button>
        </section>
      ) : null}

      <section className="hero p-5" aria-label="Summary">
        <div className="flex items-center gap-3">
          {txn.kind === 'transfer' ? null : <CategoryIcon icon={category?.icon} color={category?.color} size="lg" />}
          <div className="min-w-0">
            <h2 className="type-display truncate text-title2">{title}</h2>
            <p className="truncate text-subhead text-ink-2">
              {[txn.payee && category ? category.name : txn.kind === 'transfer' ? 'Transfer' : txn.kind === 'adjustment' ? 'Adjustment' : null, fmtDateLong(date)].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <div className="mt-4">
          <Amount value={txn.amount} currency={txn.currency} kind={kindOf(txn)} size="hero" context={txn.kind === 'income' ? 'received' : txn.kind === 'expense' ? 'spent' : undefined} />
        </div>
        {split ? (
          <p className="mt-1 text-subhead text-ink-2">
            Your share <Amount value={txn.my_share ?? 0} currency={txn.currency} size="inherit" tone={false} kind="neutral" />
          </p>
        ) : null}
        {txn.currency !== base && txn.amount_base !== txn.amount ? (
          <p className="mt-1 text-subhead text-ink-2">
            About <Amount value={txn.amount_base} size="inherit" tone={false} kind="neutral" /> at {txn.fx_rate}
          </p>
        ) : null}
        <p className="mt-3 flex items-center gap-1.5 text-subhead">
          {txn.status === 'pending' ? (
            <>
              <Clock size={18} weight="fill" className="text-warn" aria-hidden />
              <span className="font-semibold text-warn">Pending</span>
              <span className="text-ink-2">· not cleared yet</span>
            </>
          ) : (
            <>
              <CheckCircle size={18} weight="fill" className="text-good" aria-hidden />
              <span className="font-semibold text-good">Cleared</span>
              <span className="text-ink-2">· {time}</span>
            </>
          )}
        </p>
      </section>

      <Section title="Details">
        {txn.kind === 'transfer' ? (
          <>
            <Row title="From" detail={txn.account_id ? (accounts[txn.account_id]?.name ?? 'Deleted account') : 'None'} to={txn.account_id && accounts[txn.account_id] ? `/accounts/${txn.account_id}` : undefined} />
            <Row title="To" detail={txn.to_account_id ? (accounts[txn.to_account_id]?.name ?? 'Deleted account') : 'None'} to={txn.to_account_id && accounts[txn.to_account_id] ? `/accounts/${txn.to_account_id}` : undefined} />
            {txn.to_amount && accounts[txn.to_account_id ?? '']?.currency !== txn.currency ? (
              <Row
                title="Received"
                detail={<Amount value={txn.to_amount} currency={accounts[txn.to_account_id ?? '']?.currency ?? txn.currency} size="inherit" tone={false} kind="neutral" />}
              />
            ) : null}
          </>
        ) : (
          <>
            <Row
              title={txn.kind === 'income' ? 'Into' : 'From'}
              detail={txn.account_id ? (accounts[txn.account_id]?.name ?? 'Deleted account') : payer ? `Paid by ${payer.name}` : 'None'}
              to={txn.account_id && accounts[txn.account_id] ? `/accounts/${txn.account_id}` : payer ? `/people/${payer.id}` : undefined}
            />
            {txn.mode_id ? <Row title="Paid with" detail={modes[txn.mode_id]?.name ?? '-'} /> : null}
            <Row title="Category" detail={category?.name ?? 'None'} />
          </>
        )}
        <Row title="Date" detail={`${fmtDateShort(date)}, ${time.toLowerCase()}`} />
        {txn.note ? <Row title="Note" subtitle={txn.note} /> : null}
        {txn.tags?.length ? (
          <Row
            title="Tags"
            accessory={
              <span className="flex flex-wrap justify-end gap-1.5">
                {txn.tags.map((t) => (
                  <span key={t} className="rounded-full bg-tint-soft px-2.5 py-1 text-footnote font-medium text-tint">
                    #{t}
                  </span>
                ))}
              </span>
            }
          />
        ) : null}
        {group ? <Row title="Group" detail={group.name} to={`/groups/${group.id}`} /> : null}
        {goal ? <Row title="Goal" detail={goal.name} to={`/goals/${goal.id}`} /> : null}
        {recurring ? <Row title="Recurring" detail={recurring.name} to={`/recurring/${recurring.id}`} /> : null}
        {txn.exclude_from_budget ? <Row title="Budget" detail="Left out" /> : null}
        {txn.source !== 'manual' ? <Row title="Source" detail={sourceLabel(txn)} /> : null}
      </Section>

      {shares.length ? (
        <Section title="Split" footer="Your part counts as spending; the rest is owed to you or by you.">
          {shares.map((s) => (
            <Row
              key={s.id}
              title={s.person_id ? (people[s.person_id]?.name ?? 'Someone') : 'You'}
              to={s.person_id && people[s.person_id] ? `/people/${s.person_id}` : undefined}
              detail={<Amount value={s.amount} currency={txn.currency} kind="neutral" size="inherit" tone={false} />}
            />
          ))}
        </Section>
      ) : null}

      {lines.length ? (
        <Section title="Categories in this payment">
          {lines.map((l) => (
            <Row
              key={l.id}
              title={l.category_id ? (cats.get(l.category_id)?.name ?? 'Category') : 'Uncategorised'}
              subtitle={l.note ?? undefined}
              detail={<Amount value={l.amount} currency={txn.currency} kind="neutral" size="inherit" tone={false} />}
            />
          ))}
        </Section>
      ) : null}

      {!deleted ? <Receipts txn={txn} receipts={receipts} /> : null}

      {!deleted ? (
        <Section title="Actions">
          {isEditable(txn) ? <Row title="Edit" icon={<PencilSimple size={17} weight="bold" />} onClick={() => openQuickAdd({ editId: txn.id })} chevron /> : null}
          {isEditable(txn) ? <Row title="Duplicate" icon={<Copy size={17} weight="bold" />} onClick={() => openQuickAdd(duplicatePrefill(txn))} chevron /> : null}
          <Row title="Delete" tone="destructive" icon={<Trash size={17} weight="bold" />} onClick={remove} />
        </Section>
      ) : null}
    </div>
  );
}

function Receipts({ txn, receipts }: { txn: Transaction; receipts: Attachment[] }) {
  const pending = usePendingReceipts((s) => s.byTxn[txn.id] ?? 0);
  const input = useRef<HTMLInputElement>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [view, setView] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState(false);

  const key = receipts.map((r) => r.id).join(',');
  useEffect(() => {
    let live = true;
    for (const r of receipts) {
      if (urls[r.id]) continue;
      receiptUrl(r.path).then((u) => live && u && setUrls((m) => ({ ...m, [r.id]: u })));
    }
    return () => {
      live = false;
    };
    // The paths of the receipts shown decide what to fetch.
  }, [key]);

  return (
    <Section title="Receipts">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        {receipts.map((r, i) => (
          <button key={r.id} type="button" onClick={() => setView(r)} aria-label={`Open receipt ${i + 1}`} className="pressable relative size-[72px] overflow-hidden rounded-[14px] bg-surface-2 shadow-[0_0_0_0.5px_var(--color-edge)]">
            {urls[r.id] ? <img src={urls[r.id]} alt="" className="size-full object-cover" /> : <span className="skeleton absolute inset-0" />}
          </button>
        ))}
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="flex h-[72px] items-center gap-2 rounded-[14px] bg-surface-2 px-4 text-subhead font-medium text-tint disabled:opacity-50"
        >
          <Camera size={20} weight="bold" aria-hidden />
          {receipts.length ? 'Add another' : 'Add a receipt'}
        </button>
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setBusy(true);
            try {
              const res = await attachReceipt(txn.id, file);
              toast(res === 'queued' ? 'Kept on this device. It uploads when you are back online.' : 'Receipt added', { tone: res === 'queued' ? 'info' : 'default' });
            } catch {
              toast('That photo could not be added.', { tone: 'error' });
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>
      {pending ? <p className="px-4 pb-3 text-footnote text-ink-2">{pending === 1 ? '1 receipt is' : `${pending} receipts are`} waiting to upload.</p> : null}

      <Sheet
        open={!!view}
        onClose={() => setView(null)}
        size="large"
        title="Receipt"
        leading={<SheetButton onClick={() => setView(null)}>Close</SheetButton>}
        trailing={
          <SheetButton
            tone="bad"
            onClick={() => {
              if (!view) return;
              const id = view.id;
              removeReceipt(id);
              setView(null);
              toast('Receipt removed', { action: { label: 'Undo', run: () => restore('attachments', id) } });
            }}
          >
            <span className="flex items-center gap-1">
              <X size={14} weight="bold" aria-hidden />
              Remove
            </span>
          </SheetButton>
        }
      >
        <div className="px-4 pb-6">{view && urls[view.id] ? <img src={urls[view.id]} alt="Receipt" className="mx-auto max-h-[70dvh] w-full rounded-[14px] object-contain" /> : <div className="skeleton h-80 rounded-[14px]" />}</div>
      </Sheet>
    </Section>
  );
}
