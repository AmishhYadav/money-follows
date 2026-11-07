// Move money between two of your accounts. A transfer is never spending or income. Between
// currencies it stores both amounts: what left and what arrived.

import { useMemo, useState } from 'react';
import { ArrowsDownUp } from '@phosphor-icons/react';
import { zonedNow } from '@core/dates.ts';
import { minorDigits, parseAmount } from '@core/money.ts';
import { ratesFromTransactions } from '@core/networth.ts';
import type { Account, Minor } from '@core/types.ts';
import { useAccounts, useBaseCurrency, useLedger, useTimeZone } from '@/data/hooks';
import { remove } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { useMoneyText } from '@/ui/Amount';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { InlineInput, PickerInput } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { AccountPicker } from './AccountPicker';
import { saveTransfer } from './data';
import { minorToText } from './Form';

export interface TransferPrefill {
  fromId?: string | null;
  toId?: string | null;
  amount?: Minor;
  note?: string;
}

export function TransferSheet({ open, onClose, prefill }: { open: boolean; onClose: () => void; prefill?: TransferPrefill | null }) {
  const accounts = useAccounts();
  const { txns } = useLedger();
  const base = useBaseCurrency();
  const tz = useTimeZone();
  const money = useMoneyText();
  const today = zonedNow(tz).date;
  const rates = useMemo(() => ratesFromTransactions(txns, base), [txns, base]);

  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [arrives, setArrives] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(open);

  if (open !== seen) {
    setSeen(open);
    if (open) {
      const from = prefill?.fromId ?? accounts.find((a) => a.type === 'bank')?.id ?? accounts[0]?.id ?? null;
      const to = prefill?.toId ?? accounts.find((a) => a.id !== from)?.id ?? null;
      const fromAcc = accounts.find((a) => a.id === from);
      setFromId(from);
      setToId(to === from ? null : to);
      setAmount(prefill?.amount && fromAcc ? minorToText(prefill.amount, fromAcc.currency) : '');
      setArrives('');
      setDate(today);
      setNote(prefill?.note ?? '');
      setError(null);
      setPicking(null);
    }
  }

  const from = accounts.find((a) => a.id === fromId) ?? null;
  const to = accounts.find((a) => a.id === toId) ?? null;
  const cross = !!from && !!to && from.currency !== to.currency;
  const out = amount.trim() && from ? parseAmount(amount, from.currency) : null;
  const inn = arrives.trim() && to ? parseAmount(arrives, to.currency) : null;
  const ready = !!from && !!to && from.id !== to.id && !!out && out > 0 && (!cross || (!!inn && inn > 0));

  const swap = () => {
    haptic();
    setFromId(toId);
    setToId(fromId);
  };

  const save = () => {
    if (!from || !to) return setError('Choose both accounts.');
    if (from.id === to.id) return setError('Pick two different accounts.');
    if (!out || out <= 0) return setError('Enter the amount that leaves ' + from.name + '.');
    if (cross && (!inn || inn <= 0)) return setError(`Enter what arrives in ${to.name} (${to.currency}).`);
    const txn = saveTransfer({ from, to, amount: out, toAmount: cross ? inn : null, date, today, timeZone: tz, note, base, rates });
    haptic('success');
    onClose();
    const text = cross
      ? `Moved ${money(out, { currency: from.currency })} from ${from.name}. ${money(inn!, { currency: to.currency })} arrived in ${to.name}.`
      : `Moved ${money(out, { currency: from.currency })} from ${from.name} to ${to.name}`;
    toast(text, { action: { label: 'Undo', run: () => remove('transactions', txn.id) } });
  };

  const side = (label: string, a: Account | null, which: 'from' | 'to') => (
    <FieldRow label={label}>
      <button type="button" onClick={() => setPicking(which)} className="flex min-h-11 min-w-0 items-center justify-end gap-2 text-body" aria-label={`${label}: ${a?.name ?? 'choose an account'}`}>
        {a ? <CategoryIcon icon={a.icon} color={a.color} size="xs" /> : null}
        <span className={`truncate ${a ? 'text-ink' : 'text-ink-3'}`}>{a?.name ?? 'Choose'}</span>
      </button>
    </FieldRow>
  );

  const digits = minorDigits(from?.currency ?? base);
  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title="Transfer"
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={save} disabled={!ready}>
            Transfer
          </SheetButton>
        }
      >
        <div className="space-y-5 px-4 pt-2 pb-6">
          <div className="card p-4">
            <label htmlFor="mf-transfer-amount" className="text-footnote font-medium text-ink-2">
              {from ? `Amount leaving ${from.name}` : 'Amount'}
            </label>
            <div className="flex items-baseline gap-2">
              {from && from.currency !== base ? <span className="num-money text-subhead text-ink-2">{from.currency}</span> : null}
              <input
                id="mf-transfer-amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                inputMode="decimal"
                placeholder={digits ? '0.00' : '0'}
                autoComplete="off"
                className="num-display mt-1 h-14 w-full min-w-0 bg-transparent text-[2.2rem] outline-none placeholder:text-ink-3"
              />
            </div>
            {cross && to ? (
              <div className="mt-2 border-t-[0.5px] border-hairline pt-3">
                <label htmlFor="mf-transfer-arrives" className="text-footnote font-medium text-ink-2">
                  Arrives in {to.name} ({to.currency})
                </label>
                <input
                  id="mf-transfer-arrives"
                  value={arrives}
                  onChange={(e) => setArrives(e.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  autoComplete="off"
                  className="num-display h-12 w-full bg-transparent text-[1.6rem] outline-none placeholder:text-ink-3"
                />
              </div>
            ) : null}
          </div>

          <div className="relative">
            <Section>
              {side('From', from, 'from')}
              {side('To', to, 'to')}
            </Section>
            <button
              type="button"
              onClick={swap}
              aria-label="Swap the two accounts"
              className="pressable glass-static absolute top-1/2 right-14 grid size-9 -translate-y-1/2 place-items-center rounded-full text-ink"
            >
              <ArrowsDownUp size={16} weight="bold" aria-hidden />
            </button>
          </div>

          <Section footer={cross ? 'Different currencies: both amounts are saved, so each balance stays exact.' : 'A transfer is not spending or income.'}>
            <FieldRow label="Date">
              <PickerInput type="date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} />
            </FieldRow>
            <FieldRow label="Note">
              <InlineInput value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
            </FieldRow>
          </Section>

          {error ? (
            <p role="alert" className="px-1 text-subhead font-medium text-bad">
              {error}
            </p>
          ) : null}
        </div>
      </Sheet>
      <AccountPicker
        open={picking !== null}
        onClose={() => setPicking(null)}
        title={picking === 'from' ? 'Move from' : 'Move to'}
        value={picking === 'from' ? fromId : toId}
        exclude={picking === 'from' ? (toId ? [toId] : undefined) : fromId ? [fromId] : undefined}
        onChange={(id) => (picking === 'from' ? setFromId(id) : setToId(id))}
      />
    </>
  );
}
