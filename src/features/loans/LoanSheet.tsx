// Add or edit a loan: what was borrowed (or lent), the rate and tenure give the EMI (or enter the
// lender's own figure), when instalments start, and the loan account it's tracked in.

import { useRef, useState } from 'react';
import { emiAmount, emiSchedule } from '@core/emi.ts';
import { parseAmount } from '@core/money.ts';
import { addMonths } from '@core/dates.ts';
import { fmtDateShort } from '@core/format.ts';
import type { Loan } from '@core/types.ts';
import { useAccounts, useBaseCurrency, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { InlineInput, PickerInput, Segmented, Stepper } from '@/ui/Controls';
import { FieldRow, Row, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { useMoneyText } from '@/ui/Amount';
import { AccountPicker } from '@/features/accounts/AccountPicker';
import { minorToText } from '@/features/accounts/Form';
import { blankLoan, saveLoan, type LoanFields } from './data';

export function LoanSheet({ open, onClose, loan, onSaved }: { open: boolean; onClose: () => void; loan?: Loan | null; onSaved?: (l: Loan) => void }) {
  const session = useRef(0);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) session.current++;
  wasOpen.current = open;
  return <LoanForm key={session.current} open={open} onClose={onClose} loan={loan} onSaved={onSaved} />;
}

interface Draft extends LoanFields {
  principalText: string;
  rateText: string;
  emiText: string;
}

const fmtTenure = (m: number) => {
  const y = Math.floor(m / 12);
  const r = m % 12;
  return [y ? `${y} yr` : '', r ? `${r} mo` : ''].filter(Boolean).join(' ') || '0 mo';
};

function LoanForm({ open, onClose, loan, onSaved }: { open: boolean; onClose: () => void; loan?: Loan | null; onSaved?: (l: Loan) => void }) {
  const today = useToday();
  const base = useBaseCurrency();
  const money = useMoneyText();
  const accounts = useAccounts({ archived: true });
  const [d, setD] = useState<Draft>(() => {
    const f: LoanFields = loan ? { ...loan } : blankLoan(addMonths(today, -1), base);
    return {
      ...f,
      principalText: f.principal ? minorToText(f.principal, f.currency) : '',
      rateText: f.annual_rate ? String(Number(f.annual_rate)) : '',
      emiText: f.emi ? minorToText(f.emi, f.currency) : '',
    };
  });
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<Draft>) => {
    setError(null);
    setD((x) => ({ ...x, ...p }));
  };
  const editing = !!loan;
  const principal = parseAmount(d.principalText, d.currency);
  const rate = d.rateText.trim() === '' ? 0 : Number(d.rateText.replace(',', '.'));
  const rateOk = Number.isFinite(rate) && rate >= 0 && rate <= 60;
  const fixedEmi = d.emiText.trim() ? parseAmount(d.emiText, d.currency) : null;
  const computed = principal && rateOk ? emiAmount(principal, rate, d.tenure_months) : 0;
  const preview = principal && principal > 0 && rateOk ? emiSchedule({ principal, annualRate: rate, months: d.tenure_months, emi: fixedEmi, startDate: d.start_date }) : null;
  const account = accounts.find((a) => a.id === d.account_id);
  const never = preview && preview.rows.length && preview.rows[preview.rows.length - 1].closing > 0;

  const save = () => {
    const name = d.name.trim();
    if (!name) return setError('Give it a name, like “Phone EMI” or “Education loan”.');
    if (principal === null || principal <= 0) return setError('Enter the amount borrowed.');
    if (!rateOk) return setError('Enter the yearly interest rate as a percent, like 10.5.');
    if (d.emiText.trim() && (fixedEmi === null || fixedEmi <= 0)) return setError('The EMI needs to be an amount above zero, or leave it empty.');
    if (never) return setError('That EMI doesn’t cover the interest, so the loan would never end.');
    const { principalText: _p, rateText: _r, emiText: _e, ...fields } = d;
    const res = saveLoan({ ...fields, name, principal, annual_rate: rate, emi: fixedEmi, lender: d.lender?.trim() || null, note: d.note?.trim() || null }, { id: loan?.id });
    haptic('success');
    onClose();
    onSaved?.(res.loan);
    toast(editing ? `Saved ${name}` : `Added ${name}`, { action: { label: 'Undo', run: res.undo } });
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title={editing ? 'Edit loan' : 'New loan'}
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={save}>
            {editing ? 'Save' : 'Add'}
          </SheetButton>
        }
      >
        <div className="space-y-6 px-4 pt-2 pb-6">
          <Segmented<Loan['direction']>
            label="Borrowed or lent"
            value={d.direction}
            onChange={(v) => set({ direction: v })}
            options={[
              { value: 'borrowed', label: 'I borrowed' },
              { value: 'lent', label: 'I lent' },
            ]}
          />

          <Section className="!mt-0">
            <FieldRow label="Name">
              <InlineInput value={d.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="Phone EMI" autoComplete="off" autoFocus={!editing} />
            </FieldRow>
            <FieldRow label={d.direction === 'borrowed' ? 'Lender' : 'Borrower'}>
              <InlineInput value={d.lender ?? ''} maxLength={60} onChange={(e) => set({ lender: e.target.value })} placeholder="Optional" />
            </FieldRow>
            <FieldRow label="Amount">
              <InlineInput value={d.principalText} inputMode="decimal" enterKeyHint="done" placeholder="0" onChange={(e) => set({ principalText: e.target.value })} aria-invalid={!!d.principalText && (principal === null || principal <= 0)} className="num-money" />
            </FieldRow>
            <FieldRow label="Interest a year">
              <span className="flex items-center gap-1">
                <InlineInput value={d.rateText} inputMode="decimal" enterKeyHint="done" placeholder="0" onChange={(e) => set({ rateText: e.target.value })} aria-invalid={!rateOk} aria-label="Interest a year, percent" className="num-money" />
                <span className="text-body text-ink-2">%</span>
              </span>
            </FieldRow>
            <FieldRow label="Tenure">
              <Stepper label="Tenure in months" value={d.tenure_months} min={1} max={480} onChange={(v) => set({ tenure_months: v })} format={fmtTenure} />
            </FieldRow>
            <FieldRow label="Taken on">
              <PickerInput type="date" value={d.start_date} required onChange={(e) => e.target.value && set({ start_date: e.target.value })} />
            </FieldRow>
          </Section>

          <Section
            title="EMI"
            footer={
              preview
                ? `First instalment ${fmtDateShort(addMonths(d.start_date, 1))}, last ${preview.payoff ? fmtDateShort(preview.payoff) : 'never'}. Interest over the loan: ${money(preview.totalInterest, { currency: d.currency })}.`
                : 'Enter the amount and rate to see the EMI.'
            }
          >
            <Row title="Calculated" detail={computed ? money(computed, { currency: d.currency }) : '—'} />
            <FieldRow label="Lender's figure" hint="Only if it differs, like a no-cost EMI.">
              <InlineInput value={d.emiText} inputMode="decimal" enterKeyHint="done" placeholder="Same" onChange={(e) => set({ emiText: e.target.value })} className="num-money" />
            </FieldRow>
          </Section>

          <Section footer="The loan account shows what you still owe; EMIs paid into it count as repayments, not spending.">
            <Row title="Loan account" detail={account?.name ?? 'None'} chevron onClick={() => setPicking(true)} />
          </Section>

          <Section>
            <FieldRow label="Note">
              <InlineInput value={d.note ?? ''} maxLength={500} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" />
            </FieldRow>
          </Section>

          {error ? (
            <p role="alert" className="px-1 text-subhead font-medium text-warn">
              {error}
            </p>
          ) : null}
        </div>
      </Sheet>
      <AccountPicker open={picking} onClose={() => setPicking(false)} title="Loan account" value={d.account_id} noneLabel="None" onChange={(id) => set({ account_id: id })} />
    </>
  );
}
