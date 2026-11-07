// "The bank says ₹X": shows the difference, then adds one adjustment for it. An adjustment moves
// this account's balance only; it is never spending or income. Undo removes it.

import { useState } from 'react';
import { CheckCircle } from '@phosphor-icons/react';
import { minorDigits, parseAmount } from '@core/money.ts';
import type { Account, Minor } from '@core/types.ts';
import { useBaseCurrency } from '@/data/hooks';
import { remove } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { Amount, useMoneyText } from '@/ui/Amount';
import { InlineInput } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { takesOwed, reconcileAccount } from './data';
import { FormNote } from './Form';

export function ReconcileSheet({ open, onClose, account, balance }: { open: boolean; onClose: () => void; account: Account; balance: Minor }) {
  const base = useBaseCurrency();
  const money = useMoneyText();
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [seen, setSeen] = useState(open);
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setText('');
      setNote('');
    }
  }

  const owes = takesOwed(account.type);
  const typed = text.trim() ? parseAmount(text, account.currency) : null;
  const invalid = text.trim() !== '' && typed === null;
  // For a card or loan the bank's statement says how much is owed; stored balances are negative for owed.
  const target = typed === null ? null : owes ? -typed : typed;
  const diff = target === null ? null : target - balance;
  const digits = minorDigits(account.currency);

  const save = () => {
    if (target === null || diff === 0) return;
    const txn = reconcileAccount({ account, current: balance, target, note, base });
    if (!txn) return;
    haptic('success');
    onClose();
    toast(`Adjusted by ${money(diff!, { sign: 'always', currency: account.currency })}`, { action: { label: 'Undo', run: () => remove('transactions', txn.id) } });
  };

  const shown = (v: Minor) => (
    <Amount value={owes ? Math.abs(v) : v} currency={account.currency} size="inherit" kind="neutral" tone={false} />
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Reconcile"
      leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
      trailing={
        <SheetButton strong onClick={save} disabled={target === null || diff === 0}>
          Adjust
        </SheetButton>
      }
    >
      <div className="space-y-5 px-4 pt-2 pb-6">
        <div>
          <p className="px-1 text-subhead text-ink-2">
            {account.name} shows{' '}
            <span className="font-semibold text-ink">
              {owes && balance <= 0 ? (
                <>
                  {shown(balance)} owed
                </>
              ) : (
                shown(balance)
              )}
            </span>
            .
          </p>
          <div className="card mt-3 p-4">
            <label htmlFor="mf-reconcile" className="text-footnote font-medium text-ink-2">
              {owes ? 'The bank says you owe' : 'The bank says the balance is'}
            </label>
            <input
              id="mf-reconcile"
              value={text}
              onChange={(e) => setText(e.target.value)}
              inputMode="decimal"
              placeholder={digits ? '0.00' : '0'}
              autoComplete="off"
              aria-invalid={invalid}
              className="num-display mt-1 h-14 w-full bg-transparent text-[2.2rem] outline-none placeholder:text-ink-3"
            />
            {invalid ? <p className="text-footnote font-medium text-bad">Enter an amount like 2500{digits ? '.50' : ''}.</p> : null}
          </div>
        </div>

        <div aria-live="polite">
          {diff === null ? null : diff === 0 ? (
            <p className="flex items-center gap-2 px-1 text-subhead text-ink-2">
              <CheckCircle size={20} weight="fill" className="text-good" aria-hidden />
              <span className="font-medium text-good">Matches</span>
              <span>Nothing to adjust.</span>
            </p>
          ) : (
            <div className="card p-4">
              <p className="text-footnote font-medium text-ink-2">Difference</p>
              <Amount value={diff} currency={account.currency} size="title" kind={diff > 0 ? 'income' : 'expense'} className="mt-0.5" />
              <p className="mt-2 text-subhead text-ink-2">
                {diff > 0 ? (owes ? 'The amount owed goes down' : 'The balance goes up') : owes ? 'The amount owed goes up' : 'The balance goes down'}. This adds one adjustment to {account.name} so it matches the bank. It does not count as spending or income.
              </p>
            </div>
          )}
        </div>

        <div>
          <Section>
            <FieldRow label="Note">
              <InlineInput value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
            </FieldRow>
          </Section>
          <FormNote>If you can find what is missing, log it instead and the difference goes away.</FormNote>
        </div>
      </div>
    </Sheet>
  );
}
