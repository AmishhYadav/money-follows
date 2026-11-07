// Add or edit a goal (name, emoji, colour, target, optional date and linked account, what's already
// saved), and the small sheet that adds money to a goal or takes some out.

import { useRef, useState } from 'react';
import { XCircle } from '@phosphor-icons/react';
import { goalPlan } from '@core/goals.ts';
import { parseAmount } from '@core/money.ts';
import { fmtDateShort } from '@core/format.ts';
import { addDays } from '@core/dates.ts';
import type { Goal } from '@core/types.ts';
import { useAccounts, useBaseCurrency, useLedger, useTable, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { InlineInput, PickerInput, Segmented } from '@/ui/Controls';
import { FieldRow, Row, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { useMoneyText } from '@/ui/Amount';
import { LiquidFill } from '@/ui/fx/LiquidFill';
import { AccountPicker } from '@/features/accounts/AccountPicker';
import { minorToText } from '@/features/accounts/Form';
import { ColorPicker } from '@/features/categories/Pickers';
import { addMove, blankGoal, moveProblem, saveGoal, type GoalFields, type MoveResult } from './data';

/** A fresh form every time a sheet opens. */
function useSession(open: boolean) {
  const session = useRef(0);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) session.current++;
  wasOpen.current = open;
  return session.current;
}

/** The last character (grapheme) typed, so typing a new emoji replaces the old one; null when empty. */
function lastGrapheme(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  const parts = 'Segmenter' in Intl ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)].map((s) => s.segment) : [...t];
  return parts[parts.length - 1] ?? null;
}

// ─── add / edit ─────────────────────────────────────────────────────────────

export function GoalSheet({ open, onClose, goal, onSaved }: { open: boolean; onClose: () => void; goal?: Goal | null; onSaved?: (g: Goal) => void }) {
  const key = useSession(open);
  return <GoalForm key={key} open={open} onClose={onClose} goal={goal} onSaved={onSaved} />;
}

interface Draft extends GoalFields {
  targetText: string;
  startText: string;
}

function GoalForm({ open, onClose, goal, onSaved }: { open: boolean; onClose: () => void; goal?: Goal | null; onSaved?: (g: Goal) => void }) {
  const today = useToday();
  const base = useBaseCurrency();
  const money = useMoneyText();
  const accounts = useAccounts({ archived: true });
  const goals = useTable('goals');
  const { balances } = useLedger();
  const [d, setD] = useState<Draft>(() => {
    const f: GoalFields = goal ? { ...goal } : blankGoal(base, Object.values(goals).filter((g) => !g.deleted_at).length);
    return { ...f, targetText: f.target ? minorToText(f.target, f.currency) : '', startText: f.starting_amount ? minorToText(f.starting_amount, f.currency) : '' };
  });
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<Draft>) => {
    setError(null);
    setD((x) => ({ ...x, ...p }));
  };
  const editing = !!goal;
  const target = parseAmount(d.targetText, d.currency);
  const start = d.startText.trim() ? parseAmount(d.startText, d.currency) : 0;
  const account = accounts.find((a) => a.id === d.account_id);
  const plan = target && target > 0 && start !== null ? goalPlan({ target, saved: start, targetDate: d.target_date, today }) : null;

  const save = () => {
    const name = d.name.trim();
    if (!name) return setError('Give it a name, like “Goa trip” or “New laptop”.');
    if (target === null || target <= 0) return setError('Enter a target above zero.');
    if (start === null || start < 0) return setError('What you already have can’t be below zero.');
    if (!editing && d.target_date && d.target_date <= today) return setError('Pick a date after today, or leave it open.');
    const { targetText: _t, startText: _s, ...fields } = d;
    const res = saveGoal({ ...fields, name, target, starting_amount: start, note: d.note?.trim() || null }, balances, { id: goal?.id });
    haptic('success');
    onClose();
    onSaved?.(res.goal);
    toast(editing ? `Saved ${name}` : `Added ${name}`, { action: { label: 'Undo', run: res.undo } });
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title={editing ? 'Edit goal' : 'New goal'}
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={save}>
            {editing ? 'Save' : 'Add'}
          </SheetButton>
        }
      >
        <div className="space-y-6 px-4 pt-2 pb-6">
          <div className="flex flex-col items-center gap-2 pt-1">
            <LiquidFill value={target && start ? start / target : 0} color={d.color} size={84}>
              <span className="text-[34px] leading-none" aria-hidden>
                {d.emoji ?? ''}
              </span>
            </LiquidFill>
          </div>

          <Section className="!mt-0">
            <FieldRow label="Name">
              <InlineInput value={d.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="Goa trip" autoComplete="off" autoFocus={!editing} />
            </FieldRow>
            <FieldRow label="Emoji">
              <InlineInput value={d.emoji ?? ''} onChange={(e) => set({ emoji: lastGrapheme(e.target.value) })} placeholder="Optional" aria-label="Emoji" className="text-right" />
            </FieldRow>
            <FieldRow label="Target">
              <InlineInput value={d.targetText} inputMode="decimal" enterKeyHint="done" placeholder="0" onChange={(e) => set({ targetText: e.target.value })} aria-invalid={!!d.targetText && (target === null || target <= 0)} className="num-money" />
            </FieldRow>
            <FieldRow label="Saved so far">
              <InlineInput value={d.startText} inputMode="decimal" enterKeyHint="done" placeholder="0" onChange={(e) => set({ startText: e.target.value })} aria-invalid={start === null} className="num-money" />
            </FieldRow>
          </Section>

          <Section
            footer={
              plan && plan.status !== 'noDate' && plan.status !== 'reached' && plan.status !== 'overdue'
                ? `About ${money(plan.perWeek, { currency: d.currency })} a week, or ${money(plan.perMonth, { currency: d.currency })} a month.`
                : 'Without a date there’s no weekly amount, just progress.'
            }
          >
            <FieldRow label="By">
              <span className="flex items-center gap-1">
                <PickerInput type="date" value={d.target_date ?? ''} min={addDays(today, 1)} onChange={(e) => set({ target_date: e.target.value || null })} aria-label="Target date" />
                {d.target_date ? (
                  <button type="button" onClick={() => set({ target_date: null })} aria-label="No date" className="relative grid size-8 place-items-center text-ink-3 before:absolute before:-inset-1.5">
                    <XCircle size={18} weight="fill" aria-hidden />
                  </button>
                ) : (
                  <span className="text-footnote text-ink-3">Any time</span>
                )}
              </span>
            </FieldRow>
          </Section>

          <Section footer={account ? `Progress never shows more than ${account.name} holds.` : 'Link the account the money sits in, so progress matches it.'}>
            <Row title="Kept in" detail={account?.name ?? 'Not linked'} chevron onClick={() => setPicking(true)} />
          </Section>

          <Section title="Colour">
            <div className="p-3">
              <ColorPicker value={d.color} onChange={(c) => set({ color: c })} />
            </div>
          </Section>

          <Section>
            <FieldRow label="Note">
              <InlineInput value={d.note ?? ''} maxLength={500} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" />
            </FieldRow>
          </Section>

          {target && d.target_date ? (
            <p className="px-1 text-footnote text-ink-2">
              {money(target, { currency: d.currency })} by {fmtDateShort(d.target_date)}
            </p>
          ) : null}

          {error ? (
            <p role="alert" className="px-1 text-subhead font-medium text-warn">
              {error}
            </p>
          ) : null}
        </div>
      </Sheet>
      <AccountPicker
        open={picking}
        onClose={() => setPicking(false)}
        title="Kept in"
        value={d.account_id}
        noneLabel="Not linked"
        onChange={(id) => {
          const a = accounts.find((x) => x.id === id);
          // A goal follows its account's currency, so the cap compares like with like.
          set({ account_id: id, currency: a && !editing ? a.currency : d.currency });
        }}
      />
    </>
  );
}

// ─── add money / take out ───────────────────────────────────────────────────

export function MoveSheet({
  open,
  onClose,
  goal,
  direction,
  onMoved,
}: {
  open: boolean;
  onClose: () => void;
  goal: Goal;
  direction: 'in' | 'out';
  onMoved?: (r: MoveResult) => void;
}) {
  const key = useSession(open);
  return <MoveForm key={key} open={open} onClose={onClose} goal={goal} initial={direction} onMoved={onMoved} />;
}

function MoveForm({ open, onClose, goal, initial, onMoved }: { open: boolean; onClose: () => void; goal: Goal; initial: 'in' | 'out'; onMoved?: (r: MoveResult) => void }) {
  const money = useMoneyText();
  const { balances } = useLedger();
  const [dir, setDir] = useState(initial);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const amount = parseAmount(text, goal.currency);
  const fmt = (v: number) => money(v, { currency: goal.currency });

  const save = () => {
    if (amount === null || amount <= 0) return setError('Enter an amount above zero.');
    const signed = dir === 'in' ? amount : -amount;
    const problem = moveProblem(goal.id, signed, balances, fmt);
    if (problem) return setError(problem);
    const res = addMove(goal.id, signed, balances, { note });
    if (!res.reached) haptic(res.milestone ? 'success' : 'tick');
    onClose();
    onMoved?.(res);
    toast(dir === 'in' ? `Added ${fmt(amount)} to ${goal.name}` : `Took ${fmt(amount)} out of ${goal.name}`, { action: { label: 'Undo', run: res.undo } });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={goal.name}
      leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
      trailing={
        <SheetButton strong onClick={save}>
          {dir === 'in' ? 'Add' : 'Take out'}
        </SheetButton>
      }
    >
      <div className="space-y-5 px-4 pt-2 pb-6">
        <Segmented<'in' | 'out'>
          label="Add or take out"
          value={dir}
          onChange={(v) => {
            setError(null);
            setDir(v);
          }}
          options={[
            { value: 'in', label: 'Add money' },
            { value: 'out', label: 'Take out' },
          ]}
        />
        <Section className="!mt-0" footer={goal.account_id ? 'This only sets the money aside. Move it into the account with a transfer if it isn’t there yet.' : 'This sets money aside for the goal; nothing moves between accounts.'}>
          <FieldRow label="Amount">
            <InlineInput
              value={text}
              inputMode="decimal"
              enterKeyHint="done"
              placeholder="0"
              autoFocus
              onChange={(e) => {
                setError(null);
                setText(e.target.value);
              }}
              onKeyDown={(e) => e.key === 'Enter' && save()}
              aria-invalid={!!text && (amount === null || amount <= 0)}
              className="num-money"
            />
          </FieldRow>
          <FieldRow label="Note">
            <InlineInput value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
          </FieldRow>
        </Section>
        {error ? (
          <p role="alert" className="px-1 text-subhead font-medium text-warn">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
