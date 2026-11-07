// Add or edit a recurring rule: what it is (bill, subscription, income, EMI, SIP, transfer), how
// much, from which account, how often and from when, whether it records itself on the due date,
// when to remind, a free trial and an end date. Opens with a fresh form each time.

import { useMemo, useRef, useState } from 'react';
import { XCircle } from '@phosphor-icons/react';
import { parseAmount } from '@core/money.ts';
import { cadenceLabel, nextDates, postsAs, KIND_LABEL } from '@core/recurrence.ts';
import { fmtDateShort } from '@core/format.ts';
import type { Freq, Recurring, RecurringKind } from '@core/types.ts';
import { useAccounts, useBaseCurrency, useCategoryMap, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { InlineInput, PickerInput, Stepper, Switch } from '@/ui/Controls';
import { FieldRow, Row, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { useMoneyText } from '@/ui/Amount';
import { AccountPicker } from '@/features/accounts/AccountPicker';
import { NativeSelect, minorToText } from '@/features/accounts/Form';
import { CategorySheet } from '@/features/quickadd/CategoryPicker';
import { blankRule, saveRule, type RuleFields } from './data';

const KINDS: Array<{ kind: RecurringKind; icon: string; color: 'orange' | 'purple' | 'green' | 'red' | 'teal' | 'blue'; hint: string }> = [
  { kind: 'bill', icon: 'receipt', color: 'orange', hint: 'Rent, electricity, a phone plan: paid on a due date.' },
  { kind: 'subscription', icon: 'repeat', color: 'purple', hint: 'Streaming, cloud storage, apps. Add a free trial if it has one.' },
  { kind: 'income', icon: 'coins', color: 'green', hint: 'Allowance, stipend, salary: money that comes in on a schedule.' },
  { kind: 'emi', icon: 'hand-coins', color: 'red', hint: 'A loan instalment. Pick the loan account to record it as a repayment.' },
  { kind: 'sip', icon: 'chart-line-up', color: 'teal', hint: 'A monthly investment into a fund account.' },
  { kind: 'transfer', icon: 'arrows-left-right', color: 'blue', hint: 'Money moving between two of your accounts.' },
];

const FREQS: Array<{ value: Freq; label: string; unit: string }> = [
  { value: 'daily', label: 'Days', unit: 'day' },
  { value: 'weekly', label: 'Weeks', unit: 'week' },
  { value: 'monthly', label: 'Months', unit: 'month' },
  { value: 'yearly', label: 'Years', unit: 'year' },
];

interface Draft extends RuleFields {
  amountText: string;
}

function draftOf(rule: Recurring | null | undefined, today: string, base: string, prefill?: Partial<RuleFields>): Draft {
  const fields = rule ? { ...rule } : blankRule(today, { currency: base, ...prefill });
  return { ...fields, amountText: fields.amount ? minorToText(fields.amount, fields.currency) : '' };
}

export function RecurringSheet({
  open,
  onClose,
  rule,
  prefill,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** Editing this rule; omit to add one. */
  rule?: Recurring | null;
  /** Starting values for a new rule (from a loan, a suggestion, a transaction). */
  prefill?: Partial<RuleFields>;
  onSaved?: (rule: Recurring) => void;
}) {
  // A fresh form every time the sheet opens.
  const session = useRef(0);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) session.current++;
  wasOpen.current = open;
  return <RuleForm key={session.current} open={open} onClose={onClose} rule={rule} prefill={prefill} onSaved={onSaved} />;
}

function RuleForm({ open, onClose, rule, prefill, onSaved }: { open: boolean; onClose: () => void; rule?: Recurring | null; prefill?: Partial<RuleFields>; onSaved?: (rule: Recurring) => void }) {
  const today = useToday();
  const base = useBaseCurrency();
  const money = useMoneyText();
  const accounts = useAccounts({ archived: true });
  const cats = useCategoryMap();
  const [d, setD] = useState<Draft>(() => draftOf(rule, today, base, prefill));
  const [picker, setPicker] = useState<null | 'account' | 'to' | 'category'>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<Draft>) => {
    setError(null);
    setD((x) => ({ ...x, ...p }));
  };
  const editing = !!rule;
  const kindInfo = KINDS.find((k) => k.kind === d.kind)!;
  const movesBetweenAccounts = d.kind === 'transfer' || d.kind === 'sip' || d.kind === 'emi';
  const showCategory = postsAs(d) !== 'transfer';
  const byMonth = d.freq === 'monthly' || d.freq === 'yearly';
  const account = accounts.find((a) => a.id === d.account_id);
  const toAccount = accounts.find((a) => a.id === d.to_account_id);
  const cat = d.category_id ? cats.get(d.category_id) : undefined;
  const amount = parseAmount(d.amountText, d.currency);

  // The next few dates, so the schedule reads as real days rather than settings.
  const preview = useMemo(
    () => nextDates({ freq: d.freq, interval: d.interval, anchor_date: d.next_due, day_rule: byMonth ? d.day_rule : 'same', ends_on: d.ends_on }, d.next_due, 3),
    [d.freq, d.interval, d.next_due, d.day_rule, d.ends_on, byMonth],
  );

  const save = () => {
    const name = d.name.trim();
    if (!name) return setError('Give it a name, like “Rent” or “Spotify”.');
    if (amount === null || amount <= 0) return setError('Enter an amount above zero.');
    if (!d.next_due) return setError('Pick the next due date.');
    if (d.ends_on && d.ends_on < d.next_due) return setError('The end date is before the next due date.');
    if (d.kind === 'transfer' && (!d.account_id || !d.to_account_id)) return setError('A transfer needs both accounts.');
    if (d.to_account_id && d.to_account_id === d.account_id) return setError('Pick two different accounts.');
    const { amountText: _t, ...fields } = d;
    const saved = saveRule(
      {
        ...fields,
        name,
        amount,
        day_rule: byMonth ? d.day_rule : 'same',
        to_account_id: movesBetweenAccounts ? d.to_account_id : null,
        category_id: showCategory ? d.category_id : null,
        trial_ends_on: d.kind === 'subscription' ? d.trial_ends_on : null,
        note: d.note?.trim() || null,
      },
      { id: rule?.id, today },
    );
    haptic('success');
    onClose();
    onSaved?.(saved.rule);
    toast(editing ? `Saved ${name}` : `Added ${name}, next on ${fmtDateShort(saved.rule.next_due)}`, { action: { label: 'Undo', run: saved.undo } });
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title={editing ? `Edit ${KIND_LABEL[d.kind].toLowerCase()}` : 'New recurring'}
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={save}>
            {editing ? 'Save' : 'Add'}
          </SheetButton>
        }
      >
        <div className="space-y-6 px-4 pt-2 pb-6">
          <div>
            <div className="no-scrollbar -mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="What kind">
              {KINDS.map((k) => {
                const on = d.kind === k.kind;
                return (
                  <button
                    key={k.kind}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      if (on) return;
                      haptic();
                      set({ kind: k.kind, category_id: (k.kind === 'income') === (cat?.kind === 'income') ? d.category_id : null });
                    }}
                    className={`pressable flex h-11 shrink-0 snap-start items-center gap-2 rounded-full pr-4 pl-1.5 text-callout font-medium ${on ? 'bg-tint-fill text-on-tint' : 'glass-static'}`}
                  >
                    <CategoryIcon icon={k.icon} color={k.color} size="xs" round />
                    {KIND_LABEL[k.kind]}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 px-1 text-footnote text-ink-2">{kindInfo.hint}</p>
          </div>

          <Section className="!mt-0">
            <FieldRow label="Name">
              <InlineInput value={d.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder={KIND_LABEL[d.kind]} autoComplete="off" autoFocus={!editing && !prefill?.name} />
            </FieldRow>
            <FieldRow label="Amount">
              <InlineInput
                value={d.amountText}
                inputMode="decimal"
                enterKeyHint="done"
                placeholder="0"
                onChange={(e) => set({ amountText: e.target.value })}
                aria-invalid={!!d.amountText && (amount === null || amount <= 0)}
                className="num-money"
              />
            </FieldRow>
            {showCategory ? (
              <Row title="Category" detail={cat ? cat.name : 'None'} chevron onClick={() => setPicker('category')} />
            ) : null}
            <Row title={d.kind === 'income' ? 'Into' : 'From'} detail={account?.name ?? 'No account'} chevron onClick={() => setPicker('account')} />
            {movesBetweenAccounts ? (
              <Row title={d.kind === 'emi' ? 'Loan account' : 'To'} detail={toAccount?.name ?? (d.kind === 'transfer' ? 'Choose' : 'None (records an expense)')} chevron onClick={() => setPicker('to')} />
            ) : null}
          </Section>

          <Section title="Schedule" footer={preview.length ? `Next: ${preview.map(fmtDateShort).join(', ')}` : 'Nothing falls due before the end date.'}>
            <FieldRow label="Repeats every">
              <span className="flex items-center gap-2">
                <Stepper label="Interval" value={d.interval} min={1} max={365} onChange={(v) => set({ interval: v })} />
                <NativeSelect aria-label="Unit" value={d.freq} onChange={(e) => set({ freq: e.target.value as Freq })}>
                  {FREQS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {d.interval === 1 ? f.unit : f.label.toLowerCase()}
                    </option>
                  ))}
                </NativeSelect>
              </span>
            </FieldRow>
            <FieldRow label={editing ? 'Next due' : 'First due'}>
              <PickerInput type="date" value={d.next_due} required onChange={(e) => e.target.value && set({ next_due: e.target.value })} />
            </FieldRow>
            {byMonth ? (
              <Row title="Last day of the month" accessory={<Switch checked={d.day_rule === 'last'} onChange={(v) => set({ day_rule: v ? 'last' : 'same' })} label="Last day of the month" />} />
            ) : null}
            <FieldRow label="Ends">
              <span className="flex items-center gap-1">
                <PickerInput type="date" value={d.ends_on ?? ''} min={d.next_due} onChange={(e) => set({ ends_on: e.target.value || null })} aria-label="End date" />
                {d.ends_on ? (
                  <button type="button" onClick={() => set({ ends_on: null })} aria-label="No end date" className="relative grid size-8 place-items-center text-ink-3 before:absolute before:-inset-1.5">
                    <XCircle size={18} weight="fill" aria-hidden />
                  </button>
                ) : (
                  <span className="text-footnote text-ink-3">Never</span>
                )}
              </span>
            </FieldRow>
            {d.kind === 'subscription' ? (
              <FieldRow label="Free trial ends">
                <span className="flex items-center gap-1">
                  <PickerInput type="date" value={d.trial_ends_on ?? ''} onChange={(e) => set({ trial_ends_on: e.target.value || null, next_due: e.target.value && e.target.value > d.next_due ? e.target.value : d.next_due })} aria-label="Free trial ends" />
                  {d.trial_ends_on ? (
                    <button type="button" onClick={() => set({ trial_ends_on: null })} aria-label="No free trial" className="relative grid size-8 place-items-center text-ink-3 before:absolute before:-inset-1.5">
                      <XCircle size={18} weight="fill" aria-hidden />
                    </button>
                  ) : null}
                </span>
              </FieldRow>
            ) : null}
          </Section>

          <Section
            footer={
              d.auto_post
                ? `Recorded for you on each due date${amount ? `, ${money(amount, { currency: d.currency })}` : ''}. You can still mark it paid early.`
                : 'You mark it paid when the money moves.'
            }
          >
            <Row title="Record automatically" accessory={<Switch checked={d.auto_post} onChange={(v) => set({ auto_post: v })} label="Record automatically" />} />
            <FieldRow label="Remind me">
              <Stepper
                label="Days before"
                value={d.remind_days}
                min={0}
                max={30}
                onChange={(v) => set({ remind_days: v })}
                format={(v) => (v === 0 ? 'On the day' : v === 1 ? '1 day before' : `${v} days before`)}
              />
            </FieldRow>
          </Section>

          <Section>
            <FieldRow label="Note">
              <InlineInput value={d.note ?? ''} maxLength={500} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" />
            </FieldRow>
          </Section>

          <p className="px-1 text-footnote text-ink-2">
            {cadenceLabel({ freq: d.freq, interval: d.interval, day_rule: byMonth ? d.day_rule : 'same' })}
            {amount ? ` · ${money(amount, { currency: d.currency })}` : ''}
            {account ? ` · ${account.name}` : ''}
          </p>

          {error ? (
            <p role="alert" className="px-1 text-subhead font-medium text-warn">
              {error}
            </p>
          ) : null}
        </div>
      </Sheet>

      <AccountPicker
        open={picker === 'account' || picker === 'to'}
        onClose={() => setPicker(null)}
        title={picker === 'to' ? (d.kind === 'emi' ? 'Loan account' : 'To account') : d.kind === 'income' ? 'Into account' : 'From account'}
        value={picker === 'to' ? d.to_account_id : d.account_id}
        noneLabel={picker === 'to' && d.kind !== 'transfer' ? 'None' : 'No account'}
        exclude={picker === 'to' ? (d.account_id ? [d.account_id] : []) : d.to_account_id ? [d.to_account_id] : []}
        onChange={(id) => (picker === 'to' ? set({ to_account_id: id }) : set({ account_id: id }))}
      />
      <CategorySheet
        open={picker === 'category'}
        onClose={() => setPicker(null)}
        kind={d.kind === 'income' ? 'income' : 'expense'}
        value={d.category_id}
        title="Category"
        onPick={(id) => {
          set({ category_id: id });
          setPicker(null);
        }}
      />
    </>
  );
}
