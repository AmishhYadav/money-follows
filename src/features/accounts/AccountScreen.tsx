// One account: its balance in words that fit (owed on a card), the actions you want from it, the
// card bill, and every movement with the balance after each day. The list ends on the same
// number as the strip and net worth because it replays the ledger's own arithmetic.

import { memo, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowsLeftRight, Plus, PencilSimple, Scales, ArrowsClockwise, HandCoins, Flag } from '@phosphor-icons/react';
import { fmtDateShort, fmtRelativeDay, fmtTime, plural } from '@core/format.ts';
import { localMinutesOf } from '@core/dates.ts';
import { accountEntries, balanceSeries, type AccountEntry } from '@core/networth.ts';
import type { Account, Category, Person, Settlement, Transaction } from '@core/types.ts';
import { useBaseCurrency, useCategoryMap, useLedger, useTable, useTimeZone, useToday } from '@/data/hooks';
import { useBack } from '@/lib/nav';
import { Amount } from '@/ui/Amount';
import { Button, IconButton } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Screen } from '@/ui/Screen';
import { BalanceChart } from '@/ui/charts';
import { openQuickAdd } from '@/features/quickadd/store';
import { AccountBalance } from './AccountBalance';
import { AccountSheet } from './AccountSheet';
import { CreditCardCard } from './CreditCardCard';
import { ReconcileSheet } from './ReconcileSheet';
import { TransferSheet, type TransferPrefill } from './TransferSheet';
import { accountSubtitle, useCardCycle } from './hooks';

const PAGE = 80;

export function AccountScreen() {
  const { id = '' } = useParams();
  const accounts = useTable('accounts');
  const account = accounts[id];
  if (!account || account.deleted_at) return <Missing />;
  return <Detail account={account} />;
}

function Missing() {
  return (
    <Screen title="Account" large={false} back backTo="/accounts">
      <div className="card px-6 py-10 text-center">
        <h2 className="type-display text-title2">That account is gone</h2>
        <p className="mt-1 mb-5 text-subhead text-ink-2">It may have been deleted on another device.</p>
        <Link to="/accounts" className="inline-flex h-11 items-center rounded-full bg-tint-fill px-5 text-callout font-medium text-on-tint">
          See all accounts
        </Link>
      </div>
    </Screen>
  );
}

function Detail({ account }: { account: Account }) {
  const goBack = useBack('/accounts');
  const { txns, balances } = useLedger();
  const settleRows = useTable('settlements');
  const tz = useTimeZone();
  const base = useBaseCurrency();
  const today = useToday();
  const balance = balances.get(account.id) ?? 0;
  const cycle = useCardCycle(account);
  const [editing, setEditing] = useState(false);
  const [reconcile, setReconcile] = useState(false);
  const [transfer, setTransfer] = useState<TransferPrefill | null>(null);
  const [shown, setShown] = useState(PAGE);

  const entries = useMemo(
    () =>
      accountEntries(
        account,
        txns.filter((t) => t.account_id === account.id || t.to_account_id === account.id),
        Object.values(settleRows).filter((s) => s.account_id === account.id),
        tz,
        base,
      ),
    [account, txns, settleRows, tz, base],
  );
  const days = useMemo(() => {
    const out: Array<{ date: string; closing: number; items: AccountEntry[] }> = [];
    for (const e of entries.slice(0, shown)) {
      const last = out[out.length - 1];
      if (last && last.date === e.date) last.items.push(e);
      else out.push({ date: e.date, closing: e.balanceAfter, items: [e] });
    }
    return out;
  }, [entries, shown]);
  const series = useMemo(() => balanceSeries(entries), [entries]);
  const movements = entries.length - 1;

  return (
    <Screen
      title={account.name}
      large={false}
      back
      backTo="/accounts"
      width="wide"
      trailing={
        <IconButton label="Edit account" onClick={() => setEditing(true)}>
          <PencilSimple size={22} />
        </IconButton>
      }
    >
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div className="flex flex-col gap-4 lg:sticky lg:top-[calc(var(--nav-h)+12px)]">
          <section className="hero p-5" aria-label="Balance">
            <div className="flex items-center gap-3">
              <CategoryIcon icon={account.icon} color={account.color} size="lg" />
              <div className="min-w-0">
                <p className="truncate text-headline font-semibold">{account.name}</p>
                <p className="truncate text-footnote text-ink-2">
                  {accountSubtitle(account)}
                  {account.archived ? ' · Archived' : ''}
                  {account.currency !== base ? ` · ${account.currency}` : ''}
                </p>
              </div>
            </div>
            <div className="mt-4" data-fly="account-balance">
              <AccountBalance account={account} balance={balance} size="hero" align="left" />
            </div>
            {account.note ? <p className="mt-3 text-footnote text-ink-2">{account.note}</p> : null}
          </section>

          <div className="grid grid-cols-2 gap-2">
            <Button
              block
              className="col-span-2"
              icon={<Plus size={18} weight="bold" aria-hidden />}
              onClick={() => openQuickAdd({ account_id: account.id, mode_id: account.default_mode_id })}
            >
              Add transaction
            </Button>
            <Button variant="gray" block icon={<ArrowsLeftRight size={18} aria-hidden />} onClick={() => setTransfer({ fromId: account.id })}>
              Transfer
            </Button>
            <Button variant="gray" block icon={<Scales size={18} aria-hidden />} onClick={() => setReconcile(true)}>
              Reconcile
            </Button>
          </div>

          {cycle ? (
            <CreditCardCard
              account={account}
              cycle={cycle}
              onEdit={() => setEditing(true)}
              onPay={() => setTransfer({ toId: account.id, amount: cycle.dueAmount > 0 ? cycle.dueAmount : cycle.owed })}
            />
          ) : null}

          <div className="card p-4">
            <BalanceChart points={series} today={today} name={`${account.name} balance`} />
          </div>
        </div>

        <section aria-label="Activity" className="min-w-0">
          <div className="mb-2 flex items-baseline justify-between px-1">
            <h2 className="text-headline font-semibold">Activity</h2>
            <p className="text-footnote text-ink-2">{movements === 0 ? 'Nothing yet' : plural(movements, 'entry', 'entries')}</p>
          </div>
          {movements === 0 ? (
            <div className="card px-5 py-6 text-subhead text-ink-2">
              Nothing logged on {account.name} yet. Tap Add transaction, or Reconcile to match what the bank says.
            </div>
          ) : null}
          <div className="flex flex-col gap-3">
            {days.map((d) => (
              <DayGroup key={d.date} date={d.date} closing={d.closing} items={d.items} account={account} today={today} />
            ))}
          </div>
          {shown < entries.length ? (
            <Button variant="gray" block className="mt-4" onClick={() => setShown((n) => n + PAGE)}>
              Show earlier
            </Button>
          ) : null}
        </section>
      </div>

      <AccountSheet open={editing} onClose={() => setEditing(false)} account={account} onDeleted={goBack} />
      <ReconcileSheet open={reconcile} onClose={() => setReconcile(false)} account={account} balance={balance} />
      <TransferSheet open={transfer !== null} onClose={() => setTransfer(null)} prefill={transfer} />
    </Screen>
  );
}

function DayGroup({ date, closing, items, account, today }: { date: string; closing: number; items: AccountEntry[]; account: Account; today: string }) {
  const opening = items.length === 1 && items[0].type === 'opening';
  return (
    <div style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 160px' }}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 px-3">
        <h3 className="text-subhead font-semibold text-ink-2">{opening ? fmtDateShort(date) : fmtRelativeDay(date, today)}</h3>
        {opening ? null : (
          <p className="text-footnote text-ink-2">
            {closing < 0 ? 'Owed' : 'Balance'}{' '}
            <Amount value={Math.abs(closing)} currency={account.currency} size="inherit" tone={false} kind="neutral" />
          </p>
        )}
      </div>
      <ul className="card-flat overflow-hidden">
        {items.map((e) => (
          <li key={e.key} className="row">
            <EntryRow entry={e} account={account} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const EntryRow = memo(function EntryRow({ entry, account }: { entry: AccountEntry; account: Account }) {
  const txns = useTable('transactions');
  const settlements = useTable('settlements');
  const people = useTable('people');
  const accounts = useTable('accounts');
  const cats = useCategoryMap();
  const tz = useTimeZone();

  if (entry.type === 'opening') {
    return (
      <Shell icon={<span className="grid size-[30px] place-items-center rounded-[9px] bg-surface-2 text-ink-2" aria-hidden><Flag size={16} weight="fill" /></span>} title="Opening balance" subtitle="Where this account started">
        <Amount value={Math.abs(entry.delta)} currency={account.currency} kind="transfer" />
      </Shell>
    );
  }

  const time = (() => {
    const m = localMinutesOf(entry.at, tz);
    return fmtTime(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  })();

  if (entry.type === 'settlement') {
    const s = settlements[entry.id!] as Settlement | undefined;
    if (!s) return null;
    const other = people[(s.from_person_id ?? s.to_person_id) ?? ''] as Person | undefined;
    const name = other?.name ?? 'someone';
    const title = s.from_person_id === null ? (s.kind === 'lend' ? `Lent to ${name}` : `Paid ${name}`) : s.kind === 'borrow' ? `Borrowed from ${name}` : `${name} paid you`;
    return (
      <Shell icon={<span className="grid size-[30px] place-items-center rounded-[9px] bg-surface-2 text-ink-2" aria-hidden><HandCoins size={16} weight="fill" /></span>} title={title} subtitle={`${s.note ? s.note + ' · ' : ''}${time}`}>
        <Amount value={Math.abs(entry.delta)} currency={account.currency} kind={entry.delta > 0 ? 'income' : 'expense'} />
      </Shell>
    );
  }

  const t = txns[entry.id!] as Transaction | undefined;
  if (!t) return null;
  const href = `/txn/${t.id}`;
  if (t.kind === 'transfer') {
    const out = t.account_id === account.id;
    const other = accounts[(out ? t.to_account_id : t.account_id) ?? ''];
    const title = out ? `Transfer to ${other?.name ?? 'another account'}` : `Transfer from ${other?.name ?? 'another account'}`;
    return (
      <Shell
        to={href}
        icon={<span className="grid size-[30px] place-items-center rounded-[9px] bg-surface-2 text-ink-2" aria-hidden><ArrowsLeftRight size={16} weight="bold" /></span>}
        title={title}
        subtitle={[t.note, time].filter(Boolean).join(' · ')}
      >
        <Amount value={Math.abs(entry.delta)} currency={account.currency} kind="transfer" />
      </Shell>
    );
  }
  if (t.kind === 'adjustment') {
    return (
      <Shell
        to={href}
        icon={<span className="grid size-[30px] place-items-center rounded-[9px] bg-surface-2 text-ink-2" aria-hidden><ArrowsClockwise size={16} weight="bold" /></span>}
        title={entry.delta >= 0 ? 'Balance adjusted up' : 'Balance adjusted down'}
        subtitle={[t.note, time].filter(Boolean).join(' · ')}
      >
        <Amount value={Math.abs(entry.delta)} currency={account.currency} kind="transfer" />
      </Shell>
    );
  }
  const cat: Category | undefined = t.category_id ? cats.get(t.category_id) : undefined;
  return (
    <Shell
      to={href}
      icon={<CategoryIcon icon={cat?.icon} color={cat?.color} size="sm" />}
      title={t.payee || cat?.name || (t.kind === 'income' ? 'Income' : 'Expense')}
      subtitle={[t.payee && cat ? cat.name : null, time].filter(Boolean).join(' · ')}
      needsReview={t.needs_review}
    >
      <Amount value={Math.abs(entry.delta)} currency={account.currency} kind={entry.delta > 0 ? 'income' : 'expense'} />
    </Shell>
  );
});

function Shell({
  icon,
  title,
  subtitle,
  to,
  needsReview,
  children,
}: {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  to?: string;
  needsReview?: boolean;
  children: ReactNode;
}) {
  const body = (
    <>
      {icon}
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-body">{title}</span>
            {needsReview ? <span className="size-1.5 shrink-0 rounded-full bg-tint-fill" aria-label="Needs review" /> : null}
          </span>
          {subtitle ? <span className="block truncate text-footnote text-ink-2">{subtitle}</span> : null}
        </span>
        <span className="shrink-0 text-right">{children}</span>
      </span>
    </>
  );
  const cls = 'flex min-h-[56px] items-center gap-3 px-4 transition-colors duration-150';
  return to ? (
    <Link to={to} className={`${cls} hover:bg-press/60 active:bg-press`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
