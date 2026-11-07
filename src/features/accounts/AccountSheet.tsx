// Add or edit an account. Adding starts from a preset (cash, bank, card…); editing shows the same
// fields. Cards take statement and due days; debts take "amount owed" as a positive number.

import { useState } from 'react';
import { Archive, ArrowCounterClockwise, Trash } from '@phosphor-icons/react';
import { ACCOUNT_PRESETS, ACCOUNT_TYPE_LABEL, type AccountPreset } from '@core/defaults.ts';
import { minorDigits, parseAmount } from '@core/money.ts';
import { zonedNow } from '@core/dates.ts';
import { ACCOUNT_TYPES, type Account, type AccountType, type ColorName } from '@core/types.ts';
import { useBaseCurrency, useModes, useTimeZone } from '@/data/hooks';
import { remove, restore } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { InlineInput, PickerInput, Switch } from '@/ui/Controls';
import { FieldRow, Section } from '@/ui/List';
import { ActionSheet, Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { ColorPicker, IconPicker } from '../categories/Pickers';
import { FormNote, NativeSelect, CURRENCIES, minorToText } from './Form';
import { accountUsage, archiveAccount, createAccount, deleteAccount, takesOwed, unarchiveAccount, updateAccount, type AccountInput } from './data';

interface Draft {
  name: string;
  type: AccountType;
  currency: string;
  /** What the person types: a balance, or an amount owed for cards and debts. */
  opening: string;
  opening_date: string;
  limit: string;
  statement_day: string;
  due_day: string;
  institution: string;
  last4: string;
  color: ColorName;
  icon: string;
  mode: string;
  inNet: boolean;
  note: string;
  preset: AccountType | null;
}

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function initial(account: Account | null | undefined, base: string, today: string, defaultMode: string): Draft {
  if (account) {
    return {
      name: account.name,
      type: account.type,
      currency: account.currency,
      opening: minorToText(takesOwed(account.type) ? -account.opening_balance : account.opening_balance, account.currency),
      opening_date: account.opening_date,
      limit: minorToText(account.credit_limit ?? 0, account.currency),
      statement_day: account.statement_day ? String(account.statement_day) : '',
      due_day: account.due_day ? String(account.due_day) : '',
      institution: account.institution ?? '',
      last4: account.last4 ?? '',
      color: account.color,
      icon: account.icon,
      mode: account.default_mode_id ?? '',
      inNet: account.include_in_net_worth,
      note: account.note ?? '',
      preset: null,
    };
  }
  const p = ACCOUNT_PRESETS.find((x) => x.type === 'bank')!;
  return {
    name: p.name,
    type: p.type,
    currency: base,
    opening: '',
    opening_date: today,
    limit: '',
    statement_day: '',
    due_day: '',
    institution: '',
    last4: '',
    color: p.color,
    icon: p.icon,
    mode: defaultMode,
    inNet: true,
    note: '',
    preset: p.type,
  };
}

export function AccountSheet({
  open,
  onClose,
  account,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  onClose: () => void;
  /** Editing this account; omit to add a new one. */
  account?: Account | null;
  onSaved?: (a: Account | { id: string }) => void;
  onDeleted?: () => void;
}) {
  const base = useBaseCurrency();
  const tz = useTimeZone();
  const modes = useModes();
  const today = zonedNow(tz).date;
  const modeFor = (key: string) => modes.find((m) => m.key === key)?.id ?? '';

  const [draft, setDraft] = useState<Draft>(() => initial(account, base, today, modeFor('upi')));
  const [seen, setSeen] = useState(open);
  const [error, setError] = useState<string | null>(null);
  const [iconOpen, setIconOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A fresh form each time the sheet opens.
  if (open !== seen) {
    setSeen(open);
    if (open) {
      setDraft(initial(account, base, today, modeFor('upi')));
      setError(null);
      setIconOpen(false);
    }
  }
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const editing = !!account;
  const usage = account ? accountUsage(account.id) : { transactions: 0, settlements: 0, total: 0 };
  const owed = takesOwed(draft.type);
  const card = draft.type === 'credit_card';

  const pickPreset = (p: AccountPreset) => {
    haptic();
    const prev = ACCOUNT_PRESETS.find((x) => x.type === draft.preset);
    set({
      preset: p.type,
      type: p.type,
      name: !draft.name.trim() || draft.name === prev?.name ? p.name : draft.name,
      icon: p.icon,
      color: p.color,
      mode: modeFor(p.mode),
    });
  };

  const save = () => {
    const name = draft.name.trim();
    if (!name) return setError('Give the account a name.');
    const digits = minorDigits(draft.currency);
    const typed = draft.opening.trim() ? parseAmount(draft.opening, draft.currency) : 0;
    if (typed === null) return setError(`Enter an amount like 2500${digits ? '.50' : ''}.`);
    const limit = draft.limit.trim() ? parseAmount(draft.limit, draft.currency) : null;
    if (card && limit !== null && limit < 0) return setError('A credit limit can’t be negative.');
    if (draft.limit.trim() && limit === null) return setError('Enter the credit limit as an amount.');
    if (draft.last4 && !/^\d{4}$/.test(draft.last4)) return setError('The last four digits should be four numbers.');
    const input: AccountInput = {
      name,
      type: draft.type,
      currency: draft.currency,
      opening_balance: owed ? -typed : typed,
      opening_date: draft.opening_date || today,
      credit_limit: limit,
      statement_day: draft.statement_day ? Number(draft.statement_day) : null,
      due_day: draft.due_day ? Number(draft.due_day) : null,
      institution: draft.institution || null,
      last4: draft.last4 || null,
      color: draft.color,
      icon: draft.icon,
      default_mode_id: draft.mode || null,
      include_in_net_worth: draft.inNet,
      note: draft.note || null,
    };
    haptic('success');
    if (account) {
      updateAccount(account.id, input);
      toast(`Saved ${name}`);
      onSaved?.(account);
    } else {
      const created = createAccount(input);
      toast(`Added ${name}`, { action: { label: 'Undo', run: () => remove('accounts', created.id) } });
      onSaved?.(created);
    }
    onClose();
  };

  const toggleArchive = () => {
    if (!account) return;
    onClose();
    if (account.archived) {
      unarchiveAccount(account.id);
      toast(`${account.name} is back in your pickers`, { action: { label: 'Undo', run: () => archiveAccount(account.id) } });
    } else {
      const undo = archiveAccount(account.id);
      toast(`Archived ${account.name}. Its history stays.`, { action: { label: 'Undo', run: () => unarchiveAccount(account.id, undo) } });
    }
  };

  const doDelete = () => {
    if (!account) return;
    const stamp = deleteAccount(account.id);
    if (!stamp) return;
    haptic('warning');
    onClose();
    onDeleted?.();
    toast(`Deleted ${account.name}`, { action: { label: 'Undo', run: () => restore('accounts', account.id) } });
  };

  const typeLabel = ACCOUNT_TYPE_LABEL[draft.type];
  const currencyLocked = editing && usage.total > 0;

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title={editing ? 'Edit account' : 'New account'}
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={save}>
            {editing ? 'Save' : 'Add'}
          </SheetButton>
        }
      >
        <div className="space-y-6 px-4 pt-2 pb-6">
          {!editing ? (
            <div>
              <p className="eyebrow mb-2 px-1">What kind of account?</p>
              <div className="no-scrollbar -mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="Account type">
                {ACCOUNT_PRESETS.map((p) => {
                  const on = draft.preset === p.type;
                  return (
                    <button
                      key={p.type}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => pickPreset(p)}
                      className={`pressable flex h-11 shrink-0 snap-start items-center gap-2 rounded-full pr-4 pl-1.5 text-callout font-medium ${on ? 'bg-tint-fill text-on-tint' : 'glass-static'}`}
                    >
                      <CategoryIcon icon={p.icon} color={p.color} size="xs" round />
                      {ACCOUNT_TYPE_LABEL[p.type]}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 px-1 text-footnote text-ink-2">{ACCOUNT_PRESETS.find((p) => p.type === draft.preset)?.hint}</p>
            </div>
          ) : null}

          <Section>
            <FieldRow label="Name">
              <InlineInput value={draft.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder={typeLabel} autoComplete="off" />
            </FieldRow>
            {editing ? (
              <FieldRow label="Type">
                <NativeSelect value={draft.type} onChange={(e) => set({ type: e.target.value as AccountType })}>
                  {ACCOUNT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ACCOUNT_TYPE_LABEL[t]}
                    </option>
                  ))}
                </NativeSelect>
              </FieldRow>
            ) : null}
            <FieldRow label="Currency">
              <NativeSelect value={draft.currency} disabled={currencyLocked} onChange={(e) => set({ currency: e.target.value })}>
                {[...new Set([draft.currency, ...CURRENCIES])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </NativeSelect>
            </FieldRow>
          </Section>

          <div>
            <Section>
              <FieldRow label={editing ? (owed ? 'Owed at the start' : 'Opening balance') : owed ? 'Amount owed now' : 'Balance now'}>
                <InlineInput
                  value={draft.opening}
                  inputMode="decimal"
                  onChange={(e) => set({ opening: e.target.value })}
                  placeholder="0"
                  className="num-money"
                  aria-label={owed ? 'Amount owed' : 'Balance'}
                />
              </FieldRow>
              {editing ? (
                <FieldRow label="Starting on">
                  <PickerInput type="date" value={draft.opening_date} max={today} onChange={(e) => set({ opening_date: e.target.value })} />
                </FieldRow>
              ) : null}
            </Section>
            <FormNote>
              {editing
                ? 'The balance is this opening amount plus everything logged since. To match your bank today, use Reconcile instead.'
                : owed
                  ? 'Enter what you owe as a positive number. It shows as due, not as a negative.'
                  : 'Roughly is fine. You can reconcile to the exact number any time.'}
            </FormNote>
          </div>

          {card ? (
            <div>
              <Section title="Card bill">
                <FieldRow label="Credit limit">
                  <InlineInput value={draft.limit} inputMode="decimal" onChange={(e) => set({ limit: e.target.value })} placeholder="Not set" className="num-money" aria-label="Credit limit" />
                </FieldRow>
                <FieldRow label="Statement day">
                  <NativeSelect value={draft.statement_day} onChange={(e) => set({ statement_day: e.target.value })}>
                    <option value="">Not set</option>
                    {DAYS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </NativeSelect>
                </FieldRow>
                <FieldRow label="Due day">
                  <NativeSelect value={draft.due_day} onChange={(e) => set({ due_day: e.target.value })}>
                    <option value="">Not set</option>
                    {DAYS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </NativeSelect>
                </FieldRow>
              </Section>
              <FormNote>With a statement and due day, the account shows this cycle’s spend and when the bill is due.</FormNote>
            </div>
          ) : null}

          <Section>
            <FieldRow label="Bank or issuer">
              <InlineInput value={draft.institution} maxLength={60} onChange={(e) => set({ institution: e.target.value })} placeholder="Optional" autoComplete="off" />
            </FieldRow>
            <FieldRow label="Last 4 digits">
              <InlineInput
                value={draft.last4}
                inputMode="numeric"
                maxLength={4}
                onChange={(e) => set({ last4: e.target.value.replace(/\D/g, '') })}
                placeholder="Optional"
                className="num"
              />
            </FieldRow>
            <FieldRow label="Usual payment mode">
              <NativeSelect value={draft.mode} onChange={(e) => set({ mode: e.target.value })}>
                <option value="">None</option>
                {modes.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </NativeSelect>
            </FieldRow>
            <FieldRow label="Count in net worth">
              <Switch checked={draft.inNet} onChange={(v) => set({ inNet: v })} label="Count in net worth" />
            </FieldRow>
          </Section>

          <div>
            <p className="eyebrow mb-2 px-4">Colour</p>
            <div className="card-flat p-2">
              <ColorPicker value={draft.color} onChange={(color) => set({ color })} name="Account colour" />
            </div>
          </div>

          <div>
            <p className="eyebrow mb-2 px-4">Icon</p>
            <div className="card-flat overflow-hidden">
              <button
                type="button"
                aria-expanded={iconOpen}
                onClick={() => setIconOpen((o) => !o)}
                className="flex min-h-14 w-full items-center gap-3 px-4 text-left hover:bg-press/60"
              >
                <CategoryIcon icon={draft.icon} color={draft.color} size="sm" />
                <span className="flex-1 text-body capitalize">{draft.icon.replace(/-/g, ' ')}</span>
                <span className="text-subhead font-medium text-tint">{iconOpen ? 'Done' : 'Change'}</span>
              </button>
              {iconOpen ? (
                <div className="border-t-[0.5px] border-hairline p-3">
                  <IconPicker value={draft.icon} color={draft.color} onChange={(icon) => set({ icon })} />
                </div>
              ) : null}
            </div>
          </div>

          <Section>
            <FieldRow label="Note">
              <InlineInput value={draft.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" />
            </FieldRow>
          </Section>

          {error ? (
            <p role="alert" className="px-1 text-subhead font-medium text-bad">
              {error}
            </p>
          ) : null}

          {account ? (
            <div className="space-y-2 pt-2">
              <Button variant="gray" block icon={account.archived ? <ArrowCounterClockwise size={18} aria-hidden /> : <Archive size={18} aria-hidden />} onClick={toggleArchive}>
                {account.archived ? 'Bring back from archive' : 'Archive account'}
              </Button>
              <p className="px-2 text-center text-footnote text-ink-2">
                {account.archived ? 'It will show in pickers again.' : 'Hides it from pickers. Its history and balance stay.'}
              </p>
              {usage.total === 0 ? (
                <Button variant="destructive" block icon={<Trash size={18} aria-hidden />} onClick={() => setConfirmDelete(true)}>
                  Delete account
                </Button>
              ) : (
                <p className="px-2 text-center text-footnote text-ink-2">It has {usage.total} {usage.total === 1 ? 'entry' : 'entries'}, so it can be archived but not deleted.</p>
              )}
            </div>
          ) : null}
        </div>
      </Sheet>
      <ActionSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={account ? `Delete “${account.name}”?` : undefined}
        message="It has no entries. You can undo this right after."
        actions={[{ label: 'Delete account', tone: 'destructive', onSelect: doDelete }]}
      />
    </>
  );
}
