// Accounts: where the money is. Net worth on top (assets minus what is owed), then every account
// grouped by what it is. Cards and loans show money owed in words. Mac sidebar root; on iPhone it
// opens from Home.

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowsLeftRight, CaretRight, Plus } from '@phosphor-icons/react';
import { fmtDayMonth } from '@core/format.ts';
import { diffDays } from '@core/dates.ts';
import type { Account } from '@core/types.ts';
import { useIsDesktop, useLedger, useToday } from '@/data/hooks';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button, IconButton } from '@/ui/Button';
import { Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Collapse } from '@/ui/Motion';
import { ReorderList } from '../categories/ReorderList';
import { AccountBalance, balanceText } from './AccountBalance';
import { AccountSheet } from './AccountSheet';
import { PlateRow } from './PlateRow';
import { TransferSheet } from './TransferSheet';
import { reorderAccounts } from './data';
import { accountSubtitle, useAccountGroups, useCardCycle, useNetWorthHistory, useNetWorthNow } from './hooks';

export function AccountsScreen() {
  const desktop = useIsDesktop();
  const { groups, archived } = useAccountGroups();
  const now = useNetWorthNow();
  const { change } = useNetWorthHistory();
  const money = useMoneyText();
  const [adding, setAdding] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [reorder, setReorder] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const count = groups.reduce((n, g) => n + g.accounts.length, 0);

  return (
    <Screen
      title="Accounts"
      ambient
      back={desktop ? undefined : 'Home'}
      backTo="/"
      trailing={
        <>
          {count > 1 ? (
            <button type="button" onClick={() => setReorder((r) => !r)} className="h-11 rounded-full px-3 text-body font-medium text-tint hover:opacity-70">
              {reorder ? 'Done' : 'Reorder'}
            </button>
          ) : null}
          <IconButton label="Add account" onClick={() => setAdding(true)}>
            <Plus size={22} weight="bold" />
          </IconButton>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {count === 0 && archived.length === 0 ? (
          <EmptyAccounts onAdd={() => setAdding(true)} />
        ) : (
          <>
            <Link to="/networth" className="hero pressable block p-5" aria-label={`Net worth ${money(now.net)}. Open net worth.`}>
              <p className="text-subhead font-medium text-ink-2">Net worth</p>
              <div className="mt-1">
                <Amount value={now.net} size="hero" roll kind="neutral" context="net worth" />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 border-t-[0.5px] border-hairline pt-3">
                <div>
                  <p className="text-footnote text-ink-2">You have</p>
                  <Amount value={now.assets} size="title" />
                </div>
                <div>
                  <p className="text-footnote text-ink-2">You owe</p>
                  <Amount value={now.liabilities} size="title" />
                </div>
              </div>
              <p className="mt-3 flex items-center justify-between gap-2 text-footnote text-ink-2">
                <span>
                  {change ? (
                    <>
                      {change.change >= 0 ? 'Up ' : 'Down '}
                      <Amount value={Math.abs(change.change)} size="inherit" tone={false} /> since {fmtDayMonth(change.since)}
                    </>
                  ) : (
                    'Assets minus what you owe'
                  )}
                </span>
                <CaretRight size={14} weight="bold" className="text-ink-3" aria-hidden />
              </p>
              {now.unconverted.length ? (
                <p className="mt-2 text-footnote text-ink-2">
                  {now.unconverted.length === 1 ? '1 account in another currency is left out' : `${now.unconverted.length} accounts in other currencies are left out`} until a transaction sets a rate.
                </p>
              ) : null}
            </Link>

            <Button variant="tinted" block icon={<ArrowsLeftRight size={18} aria-hidden />} onClick={() => setTransfer(true)} disabled={count < 2}>
              Transfer between accounts
            </Button>

            <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-5">
              {groups.map((g) => (
                <Section key={g.key} title={g.title}>
                  {reorder ? (
                    <ReorderList
                      items={g.accounts}
                      nameOf={(a) => a.name}
                      onReorder={(ids) => reorderWithin(ids, groups.flatMap((x) => x.accounts))}
                      renderItem={(a, handle) => <AccountRow account={a} handle={handle} />}
                    />
                  ) : (
                    g.accounts.map((a) => <AccountRow key={a.id} account={a} />)
                  )}
                </Section>
              ))}
            </div>

            {archived.length ? (
              <div>
                <button
                  type="button"
                  aria-expanded={showArchived}
                  onClick={() => setShowArchived((v) => !v)}
                  className="flex h-11 items-center gap-1 px-4 text-subhead font-medium text-ink-2"
                >
                  Archived ({archived.length})
                  <CaretRight size={13} weight="bold" className={`transition-transform duration-200 ${showArchived ? 'rotate-90' : ''}`} aria-hidden />
                </button>
                <Collapse show={showArchived}>
                  <Section>
                    {archived.map((a) => (
                      <AccountRow key={a.id} account={a} />
                    ))}
                  </Section>
                </Collapse>
              </div>
            ) : null}
          </>
        )}
      </div>
      <AccountSheet open={adding} onClose={() => setAdding(false)} />
      <TransferSheet open={transfer} onClose={() => setTransfer(false)} />
    </Screen>
  );
}

/** Reordering inside one group keeps the other groups' positions: renumber the whole list in group order. */
function reorderWithin(groupIds: string[], all: Account[]) {
  const inGroup = new Set(groupIds);
  const firstIndex = all.findIndex((a) => inGroup.has(a.id));
  const rest = all.filter((a) => !inGroup.has(a.id)).map((a) => a.id);
  rest.splice(firstIndex, 0, ...groupIds);
  reorderAccounts(rest);
}

function AccountRow({ account: a, handle }: { account: Account; handle?: ReactNode }) {
  const { balances } = useLedger();
  const today = useToday();
  const money = useMoneyText();
  const bal = balances.get(a.id) ?? 0;
  const cycle = useCardCycle(a);
  const bits = [accountSubtitle(a)];
  if (a.archived) bits.push('Archived');
  else if (!a.include_in_net_worth) bits.push('Not in net worth');
  else if (cycle && cycle.dueAmount > 0 && cycle.dueDate) {
    const d = diffDays(today, cycle.dueDate);
    bits.push(d < 0 ? 'Overdue' : d === 0 ? 'Due today' : `Due ${fmtDayMonth(cycle.dueDate)}`);
  }
  return (
    <PlateRow
      to={`/accounts/${a.id}`}
      icon={a.icon}
      color={a.color}
      size="md"
      title={a.name}
      subtitle={bits.join(' · ')}
      dim={a.archived}
      leading={handle}
      label={`${a.name}, ${balanceText(a, bal, money)}`}
      trailing={<AccountBalance account={a} balance={bal} />}
    />
  );
}

function EmptyAccounts({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="card flex flex-col items-center px-6 py-10 text-center">
      <h2 className="type-display text-title2">No accounts yet</h2>
      <p className="mt-1 mb-5 max-w-[30ch] text-subhead text-ink-2">Add cash, a bank account or a card to see where your money is.</p>
      <Button onClick={onAdd} icon={<Plus size={18} weight="bold" aria-hidden />}>
        Add an account
      </Button>
    </div>
  );
}
