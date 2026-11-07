// One person: what is between you and them, what it is for, and how to settle it. The top card
// holds the balance (it rolls to zero when you settle, and a check draws on their avatar). The
// primary action is Settle up; reminding them and lending sit beside it.

import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowDownLeft, ArrowUpRight, HandCoins, PaperPlaneTilt, PencilSimple, Receipt } from '@phosphor-icons/react';
import { localDateOf } from '@core/dates.ts';
import { fmtDayMonth, fmtRelativeDay } from '@core/format.ts';
import { spokenAmountText } from '@/features/settings/privacy';
import type { PersonEntry, PersonEntryKind } from '@core/people.ts';
import type { Group, Person } from '@core/types.ts';
import { useBaseCurrency, useTable, useTimeZone, useToday } from '@/data/hooks';
import { remove, restore } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { Amount } from '@/ui/Amount';
import { Button, IconButton } from '@/ui/Button';
import { Screen } from '@/ui/Screen';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { useMoneyText } from '@/ui/Amount';
import { ShareSheet } from '../share/ShareSheet';
import { LendSheet } from './LendSheet';
import { PersonAvatar } from './PersonAvatar';
import { PersonSheet } from './PersonSheet';
import { SettleSheet, startFor } from './SettleSheet';
import { usePersonBalances, usePersonLedger, useAllPeople } from './data';
import { BalanceAmount, EmptyCard, firstName } from './parts';

export function PersonScreen() {
  const { id = '' } = useParams();
  const people = useAllPeople();
  const person = people.find((p) => p.id === id);
  if (!person) {
    return (
      <Screen title="Person" large={false} back="People" backTo="/people">
        <EmptyCard title="Not found">This person is not here any more. They may have been deleted.</EmptyCard>
      </Screen>
    );
  }
  return <PersonDetail key={person.id} person={person} />;
}

function PersonDetail({ person }: { person: Person }) {
  const balances = usePersonBalances();
  const entries = usePersonLedger(person.id);
  const balance = balances.get(person.id) ?? 0;
  const money = useMoneyText();
  const groupRows = useTable('groups');
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [settling, setSettling] = useState(false);
  const [lending, setLending] = useState(false);
  const [done, setDone] = useState(false);
  const [open, setOpen] = useState<PersonEntry | null>(null);
  const name = firstName(person.name);

  const flashCheck = () => {
    setDone(true);
    window.setTimeout(() => setDone(false), 2400);
  };

  return (
    <Screen
      title={person.name}
      large={false}
      width="wide"
      back="People"
      backTo="/people"
      trailing={
        <IconButton label={`Edit ${person.name}`} onClick={() => setEditing(true)}>
          <PencilSimple size={21} />
        </IconButton>
      }
    >
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start lg:gap-x-8">
        <div className="flex flex-col gap-4 lg:sticky lg:top-[calc(var(--nav-h)+16px)]">
          <section className="hero p-5" aria-label={`Balance with ${person.name}`}>
            <div className="flex items-center gap-3">
              <PersonAvatar person={person} size={56} done={done} />
              <div className="min-w-0">
                <h1 className="type-display truncate text-title2">{person.name}</h1>
                <p className="truncate text-footnote text-ink-2">{person.upi_id ?? person.phone ?? 'No UPI ID or phone yet'}</p>
              </div>
            </div>
            <div className="mt-5">
              <p className="text-subhead font-medium text-ink-2">{balance === 0 ? 'Settled' : balance > 0 ? `${name} owes you` : `You owe ${name}`}</p>
              <div className="mt-0.5" role="status">
                <BalanceAmount balance={balance} size="hero" roll />
              </div>
            </div>
            <div className="mt-5 space-y-2">
              {balance !== 0 ? (
                <Button size="lg" block onClick={() => setSettling(true)}>
                  Settle up
                </Button>
              ) : (
                <Button size="lg" block icon={<HandCoins size={19} aria-hidden />} onClick={() => setLending(true)}>
                  Lend or borrow
                </Button>
              )}
              <div className={`grid gap-2 ${balance !== 0 ? 'grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))]' : ''}`}>
                <Button variant="tinted" icon={<PaperPlaneTilt size={17} aria-hidden />} onClick={() => setSharing(true)}>
                  {balance > 0 ? 'Remind' : 'Share'}
                </Button>
                {balance !== 0 ? (
                  <Button variant="tinted" onClick={() => setLending(true)}>
                    Lend or borrow
                  </Button>
                ) : null}
              </div>
            </div>
          </section>
          {person.note ? <p className="px-2 text-subhead text-ink-2">{person.note}</p> : null}
        </div>

        <section aria-label="History">
          <h2 className="eyebrow mb-2 px-4">History</h2>
          {entries.length === 0 ? (
            <EmptyCard title="Nothing yet">Split a bill with {name} from Quick Add, or record money you lent or borrowed. It will show up here.</EmptyCard>
          ) : (
            <ul className="card-flat overflow-hidden">
              {entries.map((e) => (
                <li key={`${e.source}:${e.id}`} className="row">
                  <LedgerRow entry={e} person={person} groups={groupRows} owes={balance > 0} onOpen={() => setOpen(e)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <PersonSheet open={editing} onClose={() => setEditing(false)} person={person} onDeleted={() => undefined} />
      <ShareSheet open={sharing} onClose={() => setSharing(false)} subject={{ kind: 'person', person, balance }} />
      <SettleSheet
        open={settling}
        onClose={() => setSettling(false)}
        person={person}
        start={startFor(balance)}
        onNeedUpi={() => {
          setSettling(false);
          window.setTimeout(() => setEditing(true), 320);
        }}
        onSettled={({ amount, direction }) => {
          if (balance - (direction === 'in' ? amount : -amount) === 0) flashCheck();
        }}
      />
      <LendSheet open={lending} onClose={() => setLending(false)} person={person} />
      <ActionSheet
        open={!!open}
        onClose={() => setOpen(null)}
        title={open ? `${PAYMENT_TITLE[open.kind](name)}, ${money(Math.abs(open.amount))}` : undefined}
        message="Deleting it puts the balance back. You can undo this right after."
        actions={[
          {
            label: 'Delete this entry',
            tone: 'destructive',
            onSelect: () => {
              if (!open) return;
              const id = open.id;
              remove('settlements', id);
              haptic('warning');
              toast('Entry deleted', { action: { label: 'Undo', run: () => restore('settlements', id) } });
            },
          },
        ]}
      />
    </Screen>
  );
}

const PAYMENT_TITLE: Record<PersonEntryKind, (name: string) => string> = {
  'they-owe': () => 'Shared expense',
  'i-owe': (n) => `${n} paid`,
  received: (n) => `${n} paid you`,
  paid: (n) => `You paid ${n}`,
  lent: (n) => `You lent ${n}`,
  borrowed: (n) => `${n} lent you`,
};

const EFFECT: Record<PersonEntryKind, string> = {
  'they-owe': 'owes you',
  'i-owe': 'you owe',
  received: 'paid you',
  paid: 'you paid',
  lent: 'you lent',
  borrowed: 'you borrowed',
};

function LedgerRow({ entry: e, person, groups, owes, onOpen }: { entry: PersonEntry; person: Person; groups: Record<string, Group>; owes: boolean; onOpen: () => void }) {
  const tz = useTimeZone();
  const today = useToday();
  const currency = useBaseCurrency();
  const hideAmounts = usePrefs((s) => s.hideAmounts);
  const name = firstName(person.name);
  const date = localDateOf(e.at, tz);
  const settlement = e.source === 'settlement';
  const groupName = e.group_id ? groups[e.group_id]?.name : null;
  const title = settlement ? PAYMENT_TITLE[e.kind](name) : e.label || 'Shared expense';
  const overdue = e.kind === 'lent' && !!e.due_on && e.due_on < today && owes;
  const second = [fmtRelativeDay(date, today), settlement ? e.label : null, groupName, e.due_on ? (overdue ? `Overdue since ${fmtDayMonth(e.due_on)}` : `Due ${fmtDayMonth(e.due_on)}`) : null].filter(Boolean).join(' · ');
  const Icon = settlement ? (e.kind === 'received' || e.kind === 'borrowed' ? ArrowDownLeft : e.kind === 'lent' || e.kind === 'paid' ? ArrowUpRight : HandCoins) : Receipt;
  const label = `${title}, ${EFFECT[e.kind]} ${spokenAmountText(Math.abs(e.amount), currency, hideAmounts)}, ${second}`;

  const body = (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-surface-2 text-ink-2" aria-hidden>
        <Icon size={18} weight="bold" />
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body">{title}</span>
          <span className={`line-clamp-2 break-words text-footnote ${overdue ? 'font-medium text-bad' : 'text-ink-2'}`}>{second}</span>
        </span>
        <span className="shrink-0 text-right" aria-hidden>
          <Amount value={Math.abs(e.amount)} kind="neutral" size="body" />
          <span className="block text-footnote text-ink-2">{EFFECT[e.kind]}</span>
        </span>
      </span>
    </>
  );
  const cls = 'flex min-h-[60px] w-full items-center gap-3 pr-4 pl-4 text-left transition-colors duration-150 hover:bg-press/60 active:bg-press';
  return settlement ? (
    <button type="button" aria-label={label} onClick={onOpen} className={cls}>
      {body}
    </button>
  ) : (
    <Link to={`/txn/${e.id}`} aria-label={label} className={cls} onClick={() => (document.documentElement.dataset.nav = 'push')}>
      {body}
    </Link>
  );
}
