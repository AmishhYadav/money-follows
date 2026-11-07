// Quick Add's "Repeat" slot: turn the transaction being saved into a recurring rule. The saved
// transaction is the first occurrence (it links to the rule and carries its dedupe key, so it
// counts as paid); the rule is next due one step later. Editing a transaction that already
// belongs to a rule shows the rule instead of offering a second one.

import { Link } from 'react-router';
import { ArrowsClockwise, CaretRight } from '@phosphor-icons/react';
import { localDateOf } from '@core/dates.ts';
import { nextAfter, recurringDedupeKey } from '@core/recurrence.ts';
import type { Freq, RecurringKind, Transaction } from '@core/types.ts';
import { newId, rowBase, useDB } from '@/data/store';
import { useTable } from '@/data/hooks';
import { NativeSelect } from '@/features/accounts/Form';
import { Switch } from '@/ui/Controls';
import type { QuickAddSlot } from '@/features/quickadd/slots';
import { blankRule } from './data';

export interface RepeatValue {
  /** The rule's id, chosen up front so the transaction can link to it in the same write. */
  id: string;
  freq: Freq;
  interval: number;
  autoPost: boolean;
  /** The transaction already belongs to this rule (editing): show it, write nothing. */
  linked?: boolean;
}

const CHOICES: Array<{ key: string; label: string; freq: Freq; interval: number }> = [
  { key: 'weekly', label: 'Every week', freq: 'weekly', interval: 1 },
  { key: 'monthly', label: 'Every month', freq: 'monthly', interval: 1 },
  { key: '28d', label: 'Every 28 days', freq: 'daily', interval: 28 },
  { key: 'quarterly', label: 'Every 3 months', freq: 'monthly', interval: 3 },
  { key: 'yearly', label: 'Every year', freq: 'yearly', interval: 1 },
];

const keyOf = (v: RepeatValue | null) => (v ? (CHOICES.find((c) => c.freq === v.freq && c.interval === v.interval)?.key ?? 'monthly') : 'never');

function RepeatField({ value, onChange }: { value: RepeatValue | null; onChange: (v: RepeatValue | null) => void }) {
  const rules = useTable('recurrings');
  if (value?.linked) {
    const rule = rules[value.id];
    return (
      <Link to={`/recurring/${value.id}`} className="flex min-h-12 items-center gap-3 px-4 text-body">
        <ArrowsClockwise size={18} weight="bold" className="text-ink-2" aria-hidden />
        <span className="flex-1">Repeats{rule ? `: ${rule.name}` : ''}</span>
        <CaretRight size={13} weight="bold" className="text-ink-3" aria-hidden />
      </Link>
    );
  }
  return (
    <>
      <div className="flex min-h-12 items-center justify-between gap-3 px-4">
        <span className="text-body">Repeat</span>
        <NativeSelect
          aria-label="Repeat"
          value={keyOf(value)}
          onChange={(e) => {
            const c = CHOICES.find((x) => x.key === e.target.value);
            onChange(c ? { id: value?.id ?? newId(), freq: c.freq, interval: c.interval, autoPost: value?.autoPost ?? false } : null);
          }}
        >
          <option value="never">Never</option>
          {CHOICES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      {value ? (
        <label className="flex min-h-12 items-center justify-between gap-3 px-4 text-body">
          Record it for me each time
          <Switch checked={value.autoPost} onChange={(v) => onChange({ ...value, autoPost: v })} label="Record it for me each time" />
        </label>
      ) : null}
    </>
  );
}

function kindFor(txn: Transaction): RecurringKind {
  if (txn.kind === 'income') return 'income';
  const cat = txn.category_id ? useDB.getState().rows.categories[txn.category_id] : undefined;
  return cat?.system_key === 'subscriptions' || cat?.name.toLowerCase().includes('subscription') ? 'subscription' : 'bill';
}

export const repeatSlot: QuickAddSlot<RepeatValue> = {
  Field: ({ value, onChange }) => <RepeatField value={value} onChange={onChange} />,

  patchTxn: (v, txn) => {
    if (v.linked || (txn.kind !== 'expense' && txn.kind !== 'income')) return {};
    const tz = useDB.getState().profile?.timezone ?? 'Asia/Kolkata';
    return { recurring_id: v.id, dedupe_key: recurringDedupeKey(v.id, localDateOf(txn.occurred_at, tz)) };
  },

  rows: (v, txn) => {
    if (v.linked || (txn.kind !== 'expense' && txn.kind !== 'income')) return [];
    const state = useDB.getState();
    const tz = state.profile?.timezone ?? 'Asia/Kolkata';
    const first = localDateOf(txn.occurred_at, tz);
    const shape = { freq: v.freq, interval: v.interval, anchor_date: first, day_rule: 'same' as const, ends_on: null };
    const cat = txn.category_id ? state.rows.categories[txn.category_id] : undefined;
    const name = (txn.payee || cat?.name || (txn.kind === 'income' ? 'Income' : 'Bill')).slice(0, 60);
    const rule = {
      ...rowBase(),
      ...blankRule(first, {
        kind: kindFor(txn),
        name,
        amount: txn.my_share ?? txn.amount,
        currency: txn.currency,
        account_id: txn.account_id,
        category_id: txn.category_id,
        payee_id: txn.payee_id,
        mode_id: txn.mode_id,
        freq: v.freq,
        interval: v.interval,
        anchor_date: first,
        next_due: nextAfter(shape, first) ?? first,
        auto_post: v.autoPost,
      }),
      id: v.id,
    };
    return [['recurrings', rule]];
  },

  initial: (source, prefill) => {
    // Editing a transaction that belongs to a rule; duplicating one starts fresh.
    if (source?.recurring_id && prefill?.editId) {
      const rule = useDB.getState().rows.recurrings[source.recurring_id];
      if (rule && !rule.deleted_at) return { id: rule.id, freq: rule.freq, interval: rule.interval, autoPost: rule.auto_post, linked: true };
    }
    return null;
  },
};
