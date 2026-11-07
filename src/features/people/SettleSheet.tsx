// Settle up with someone: record that they paid you, or that you paid them, in cash, UPI or by
// bank. "Pay via UPI" opens your UPI app with the amount and their UPI ID filled in; when you come
// back it asks "Did you pay ₹X to Rahul?" and only records the payment if you say yes.
//
// `SettleForm` is the body; `SettleSheet` puts it in a sheet (from a person or a group's plan) and
// the /settle/:personId screen puts it on a page.

import { useState } from 'react';
import { CaretRight, QrCode } from '@phosphor-icons/react';
import { parseAmount } from '@core/money.ts';
import { upiLink } from '@core/upi.ts';
import type { Minor, Person } from '@core/types.ts';
import { useAccounts, useBaseCurrency, useTimeZone, useToday } from '@/data/hooks';
import { remove } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { InlineInput, PickerInput, Segmented } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { AccountPicker } from '../accounts/AccountPicker';
import { minorToText } from '../accounts/Form';
import { recordSettlement, settlementDefaults } from './data';
import { PersonAvatar } from './PersonAvatar';
import { firstName } from './parts';

type Direction = 'in' | 'out';
type Method = 'cash' | 'upi' | 'net_banking';

export interface SettleStart {
  direction: Direction;
  amount: Minor;
}

/** What a settle-up starts with: the person pays you when they owe you, you pay them when you owe. */
export function startFor(balance: Minor): SettleStart {
  return { direction: balance < 0 ? 'out' : 'in', amount: Math.abs(balance) };
}

export function SettleForm({
  person,
  start,
  groupId = null,
  onSettled,
  onNeedUpi,
}: {
  person: Person;
  start: SettleStart;
  /** Records the payment against a group (its settle plan). */
  groupId?: string | null;
  onSettled: (info: { amount: Minor; direction: Direction }) => void;
  /** Asked to open the person's editor so a UPI ID can be added. */
  onNeedUpi?: () => void;
}) {
  const currency = useBaseCurrency();
  const money = useMoneyText();
  const tz = useTimeZone();
  const today = useToday();
  const accounts = useAccounts();
  const [direction, setDirection] = useState<Direction>(start.direction);
  const [amountText, setAmountText] = useState(minorToText(start.amount, currency));
  const [method, setMethod] = useState<Method>('upi');
  const [account, setAccount] = useState<string | null>(() => settlementDefaults('upi').account_id);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [pickAccount, setPickAccount] = useState(false);
  const [awaiting, setAwaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = firstName(person.name);

  const amount = parseAmount(amountText, currency);
  const valid = amount !== null && amount > 0;
  const accountName = accounts.find((a) => a.id === account)?.name ?? 'None';
  const link = direction === 'out' && valid && person.upi_id ? upiLink({ vpa: person.upi_id, name: person.name, amount, note: note.trim() || 'Settling up' }) : null;

  const chooseMethod = (m: Method) => {
    setMethod(m);
    setAccount(settlementDefaults(m).account_id);
    setAwaiting(false);
  };

  const record = () => {
    if (!valid || amount === null) {
      setError('Enter the amount.');
      haptic('warning');
      return;
    }
    const row = recordSettlement({
      kind: 'settle',
      from: direction === 'in' ? person.id : null,
      to: direction === 'in' ? null : person.id,
      amount,
      currency,
      account_id: account,
      mode_id: settlementDefaults(method).mode_id,
      group_id: groupId,
      date,
      note,
      today,
      timeZone: tz,
    });
    haptic('success');
    toast(direction === 'in' ? `${name} paid you ${money(amount)}` : `You paid ${name} ${money(amount)}`, { action: { label: 'Undo', run: () => remove('settlements', row.id) } });
    onSettled({ amount, direction });
  };

  // The question is on screen as soon as the UPI app opens, so it is waiting when you come back.
  const payViaUpi = () => {
    if (!link) return;
    haptic();
    setAwaiting(true);
    window.location.href = link;
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 px-1">
        <PersonAvatar person={person} size={44} />
        <div className="min-w-0">
          <p className="truncate text-headline font-semibold">{person.name}</p>
          <p className="truncate text-footnote text-ink-2">{person.upi_id ?? 'No UPI ID saved'}</p>
        </div>
      </div>

      <Segmented<Direction>
        label="Who paid"
        value={direction}
        onChange={(d) => {
          setDirection(d);
          setAwaiting(false);
        }}
        options={[
          { value: 'in', label: `${name} paid you` },
          { value: 'out', label: `You paid ${name}` },
        ]}
      />

      <div className="card px-4 py-5 text-center">
        <label className="block text-subhead text-ink-2" htmlFor="settle-amount">
          Amount
        </label>
        <div className="mt-1 flex items-center justify-center gap-1">
          <span className="num-display text-title1 text-ink-2" aria-hidden>
            {currency === 'INR' ? '₹' : currency}
          </span>
          <input
            id="settle-amount"
            value={amountText}
            onChange={(e) => {
              setAmountText(e.target.value);
              setError(null);
              setAwaiting(false);
            }}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            placeholder="0"
            aria-invalid={!!error}
            className="num-display w-[7ch] min-w-0 bg-transparent text-center text-[2.4rem] outline-none placeholder:text-ink-3"
          />
        </div>
        {error ? (
          <p role="alert" className="mt-1 text-footnote font-medium text-warn">
            {error}
          </p>
        ) : start.amount > 0 && amount !== null && amount < start.amount ? (
          <p className="mt-1 text-footnote text-ink-2">Part payment. {money(start.amount - amount)} stays open.</p>
        ) : null}
      </div>

      <Segmented<Method>
        label="How"
        value={method}
        onChange={chooseMethod}
        options={[
          { value: 'upi', label: 'UPI' },
          { value: 'cash', label: 'Cash' },
          { value: 'net_banking', label: 'Bank' },
        ]}
      />

      <Section>
        <button type="button" onClick={() => setPickAccount(true)} className="row flex min-h-11 w-full items-center gap-3 pr-4 pl-4 text-left hover:bg-press/60 active:bg-press">
          <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
            <span className="flex-1 text-body">{direction === 'in' ? 'Received in' : 'Paid from'}</span>
            <span className="truncate text-body text-ink-2">{accountName}</span>
            <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
          </span>
        </button>
        <FieldRow label="Date">
          <PickerInput type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Date" />
        </FieldRow>
        <FieldRow label="Note">
          <InlineInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" maxLength={200} enterKeyHint="done" aria-label="Note" />
        </FieldRow>
      </Section>

      {awaiting && link ? (
        <div className="card m-pop-in space-y-3 p-4" role="group" aria-label="Confirm payment">
          <p className="text-body font-medium">
            Did you pay <Amount value={amount ?? 0} size="inherit" kind="neutral" tone={false} /> to {name}?
          </p>
          <p className="text-footnote text-ink-2">Only a yes records it. Closing your UPI app without paying changes nothing.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="gray" onClick={() => setAwaiting(false)}>
              Not yet
            </Button>
            <Button onClick={record}>Yes, I paid</Button>
          </div>
        </div>
      ) : direction === 'out' && method === 'upi' ? (
        <div className="space-y-2">
          {link ? (
            <>
              <Button size="lg" block icon={<QrCode size={19} weight="bold" aria-hidden />} onClick={payViaUpi}>
                Pay via UPI
              </Button>
              <Button variant="plain" block onClick={record}>
                I already paid
              </Button>
            </>
          ) : (
            <>
              <Button size="lg" block onClick={record}>
                Record payment
              </Button>
              {!person.upi_id && onNeedUpi ? (
                <Button variant="plain" block onClick={onNeedUpi}>
                  Add {name}'s UPI ID to pay from here
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <Button size="lg" block onClick={record}>
          Record payment
        </Button>
      )}

      <AccountPicker open={pickAccount} onClose={() => setPickAccount(false)} value={account} onChange={setAccount} title={direction === 'in' ? 'Received in' : 'Paid from'} noneLabel="No account" />
    </div>
  );
}

export function SettleSheet({
  open,
  onClose,
  person,
  start,
  groupId,
  onSettled,
  onNeedUpi,
}: {
  open: boolean;
  onClose: () => void;
  person: Person | null;
  start: SettleStart;
  groupId?: string | null;
  onSettled?: (info: { amount: Minor; direction: Direction }) => void;
  onNeedUpi?: () => void;
}) {
  // A fresh form each time it opens.
  const [session, setSession] = useState(0);
  const [seen, setSeen] = useState(open);
  if (open !== seen) {
    setSeen(open);
    if (open) setSession((s) => s + 1);
  }
  return (
    <Sheet open={open} onClose={onClose} size="large" title="Settle up" leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}>
      <div className="px-4 pt-2 pb-6">
        {person ? (
          <SettleForm
            key={`${session}:${person.id}`}
            person={person}
            start={start}
            groupId={groupId}
            onNeedUpi={onNeedUpi}
            onSettled={(info) => {
              onClose();
              onSettled?.(info);
            }}
          />
        ) : null}
      </div>
    </Sheet>
  );
}
