// Lend or borrow: money you gave or got that is meant to come back. It moves one person's balance
// (lent: they owe you; borrowed: you owe them) and, if you pick an account, that account's balance.

import { useState } from 'react';
import { CaretRight } from '@phosphor-icons/react';
import { parseAmount } from '@core/money.ts';
import { addDays } from '@core/dates.ts';
import type { Person } from '@core/types.ts';
import { useAccounts, useBaseCurrency, useTimeZone, useToday } from '@/data/hooks';
import { remove } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { useMoneyText } from '@/ui/Amount';
import { InlineInput, PickerInput, Segmented } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { AccountPicker } from '../accounts/AccountPicker';
import { usePersonMap, recordSettlement, settlementDefaults } from './data';
import { PersonAvatar } from './PersonAvatar';
import { PersonPicker } from './PersonPicker';
import { firstName } from './parts';

type Kind = 'lend' | 'borrow';

export function LendSheet({
  open,
  onClose,
  person,
  kind: initialKind = 'lend',
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** Preselect someone (from their screen); omit to choose. */
  person?: Person | null;
  kind?: Kind;
  onSaved?: (personId: string) => void;
}) {
  const currency = useBaseCurrency();
  const money = useMoneyText();
  const tz = useTimeZone();
  const today = useToday();
  const people = usePersonMap();
  const accounts = useAccounts();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [who, setWho] = useState<string | null>(person?.id ?? null);
  const [amountText, setAmountText] = useState('');
  const [account, setAccount] = useState<string | null>(() => settlementDefaults('upi').account_id);
  const [date, setDate] = useState(today);
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [pickWho, setPickWho] = useState(false);
  const [pickAccount, setPickAccount] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(open);
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setKind(initialKind);
      setWho(person?.id ?? null);
      setAmountText('');
      setAccount(settlementDefaults('upi').account_id);
      setDate(today);
      setDue('');
      setNote('');
      setError(null);
    }
  }

  const chosen = who ? people.get(who) : undefined;
  const accountName = accounts.find((a) => a.id === account)?.name ?? 'None';

  const save = () => {
    const amount = parseAmount(amountText, currency);
    if (!chosen) return setError('Choose who this is with.');
    if (amount === null || amount <= 0) return setError('Enter the amount.');
    if (due && due < date) return setError('The due date can not be before the day it happened.');
    const row = recordSettlement({
      kind,
      from: kind === 'lend' ? null : chosen.id,
      to: kind === 'lend' ? chosen.id : null,
      amount,
      currency,
      account_id: account,
      mode_id: settlementDefaults('upi').mode_id,
      date,
      due_on: due || null,
      note,
      today,
      timeZone: tz,
    });
    haptic('success');
    toast(kind === 'lend' ? `Lent ${money(amount)} to ${firstName(chosen.name)}` : `Borrowed ${money(amount)} from ${firstName(chosen.name)}`, {
      action: { label: 'Undo', run: () => remove('settlements', row.id) },
    });
    onSaved?.(chosen.id);
    onClose();
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title="Lend or borrow"
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={save}>
            Save
          </SheetButton>
        }
      >
        <form
          className="space-y-5 px-4 pt-2 pb-6"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Segmented<Kind>
            label="Lent or borrowed"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'lend', label: 'I lent' },
              { value: 'borrow', label: 'I borrowed' },
            ]}
          />

          <Section>
            <button type="button" onClick={() => setPickWho(true)} className="row flex min-h-14 w-full items-center gap-3 pr-4 pl-4 text-left hover:bg-press/60 active:bg-press">
              <PersonAvatar person={chosen ?? null} size={32} />
              <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                <span className="flex-1 text-body">{kind === 'lend' ? 'Lent to' : 'Borrowed from'}</span>
                <span className={`truncate text-body ${chosen ? 'text-ink-2' : 'text-tint'}`}>{chosen?.name ?? 'Choose'}</span>
                <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
              </span>
            </button>
            <FieldRow label="Amount">
              <InlineInput value={amountText} onChange={(e) => (setAmountText(e.target.value), setError(null))} inputMode="decimal" placeholder="0" className="num-money" autoComplete="off" enterKeyHint="next" aria-label="Amount" />
            </FieldRow>
          </Section>

          <Section>
            <button type="button" onClick={() => setPickAccount(true)} className="row flex min-h-11 w-full items-center gap-3 pr-4 pl-4 text-left hover:bg-press/60 active:bg-press">
              <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                <span className="flex-1 text-body">{kind === 'lend' ? 'Paid from' : 'Received in'}</span>
                <span className="truncate text-body text-ink-2">{accountName}</span>
                <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
              </span>
            </button>
            <FieldRow label="Date">
              <PickerInput type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Date" />
            </FieldRow>
            <FieldRow label="Due date">
              <span className="flex items-center gap-2">
                {due ? (
                  <button type="button" onClick={() => setDue('')} className="text-subhead font-medium text-tint">
                    Clear
                  </button>
                ) : (
                  <button type="button" onClick={() => setDue(addDays(today, 30))} className="text-subhead font-medium text-tint">
                    In 30 days
                  </button>
                )}
                <PickerInput type="date" value={due} min={date} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
              </span>
            </FieldRow>
            <FieldRow label="Note">
              <InlineInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" maxLength={200} enterKeyHint="done" aria-label="Note" />
            </FieldRow>
          </Section>

          {error ? (
            <p role="alert" className="px-1 text-subhead font-medium text-bad">
              {error}
            </p>
          ) : null}
          <button type="submit" hidden />
        </form>
      </Sheet>
      <PersonPicker open={pickWho} onClose={() => setPickWho(false)} value={who} onChange={setWho} title={kind === 'lend' ? 'Lent to' : 'Borrowed from'} />
      <AccountPicker open={pickAccount} onClose={() => setPickAccount(false)} value={account} onChange={setAccount} title={kind === 'lend' ? 'Paid from' : 'Received in'} noneLabel="No account" />
    </>
  );
}
