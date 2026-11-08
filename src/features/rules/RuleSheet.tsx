import { useMemo, useState } from 'react';
import { Plus, Trash, WarningCircle } from '@phosphor-icons/react';
import { useAccounts, useCategories, useModes, useProfile } from '@/data/hooks';
import { matchRule } from '@core/rules';
import { currencySymbol, fromMajor, parseAmount } from '@core/money';
import { plural } from '@core/format';
import type { Rule, RuleActions, RuleCondition, RuleField, RuleOp, UUID } from '@core/types';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
import { InlineInput, Segmented, Switch, TextField } from '@/ui/Controls';
import { FieldRow, Row, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { minorToText, NativeSelect } from '../accounts/Form';
import { SelectField, useTransactions } from '../capture/feature-ui';
import { deleteRule, saveRule, undoDeleteRule, type RuleDraft } from './data';

const FIELD_OPTIONS: Array<{ value: RuleField; label: string }> = [
  { value: 'payee', label: 'Payee' },
  { value: 'note', label: 'Note' },
  { value: 'amount', label: 'Amount' },
  { value: 'source', label: 'Source' },
  { value: 'kind', label: 'Kind' },
  { value: 'account', label: 'Account' },
  { value: 'mode', label: 'Payment mode' },
  { value: 'category', label: 'Category' },
];

const TEXT_OPS: Array<{ value: RuleOp; label: string }> = [
  { value: 'contains', label: 'contains' },
  { value: 'equals', label: 'equals' },
  { value: 'starts_with', label: 'starts with' },
  { value: 'ends_with', label: 'ends with' },
];

const AMOUNT_OPS: Array<{ value: RuleOp; label: string }> = [
  { value: 'lt', label: 'is less than' },
  { value: 'gt', label: 'is greater than' },
  { value: 'equals', label: 'equals' },
  { value: 'between', label: 'is between' },
];

function opsForField(field: RuleField): Array<{ value: RuleOp; label: string }> {
  if (field === 'amount') return AMOUNT_OPS;
  if (field === 'account' || field === 'mode' || field === 'source' || field === 'kind' || field === 'category') {
    return [{ value: 'is', label: 'is' }];
  }
  return TEXT_OPS;
}


const SOURCE_OPTIONS = [
  { value: 'sms', label: 'SMS capture' },
  { value: 'shortcut', label: 'Shortcut' },
  { value: 'import', label: 'CSV import' },
  { value: 'manual', label: 'Manual entry' },
  { value: 'claude', label: 'Claude' },
];

const KIND_OPTIONS = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
];

type NamedRow = { id: string; name: string };
const toOptions = (rows: NamedRow[], first?: { value: string; label: string }) => [
  ...(first ? [first] : []),
  ...rows.map((r) => ({ value: r.id, label: r.name })),
];

/**
 * A money field that keeps what was typed. "1." stays "1." while the amount (100 paise) is passed
 * up on every valid keystroke; the text tidies itself on blur or Return.
 */
function AmountField({ label, minor, currency, onChange }: { label: string; minor: number; currency: string; onChange: (minor: number) => void }) {
  const parse = (t: string): number | null => {
    if (!t.trim()) return 0;
    const m = parseAmount(t, currency);
    return m !== null && m >= 0 ? m : null;
  };
  const [text, setText] = useState(() => minorToText(minor, currency));
  const [seen, setSeen] = useState(minor);
  // The amount changed from outside (a new default): show it, unless the text already says the same.
  if (minor !== seen) {
    setSeen(minor);
    if (parse(text) !== minor) setText(minorToText(minor, currency));
  }
  const tidy = () => {
    const m = parse(text);
    setText(minorToText(m ?? minor, currency));
  };
  return (
    <TextField
      label={label}
      inputMode="decimal"
      autoComplete="off"
      enterKeyHint="done"
      placeholder="0"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const m = parse(e.target.value);
        if (m !== null && m !== minor) onChange(m);
      }}
      onBlur={tidy}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

interface ConditionEditorProps {
  cond: RuleCondition;
  index: number;
  total: number;
  currency: string;
  accounts: NamedRow[];
  categories: NamedRow[];
  modes: NamedRow[];
  onChange: (patch: Partial<RuleCondition>) => void;
  onRemove: () => void;
}

function ConditionEditor({ cond, index, total, currency, accounts, categories, modes, onChange, onRemove }: ConditionEditorProps) {
  const n = index + 1;
  const symbol = currencySymbol(currency);
  const pair = Array.isArray(cond.value) ? cond.value : null;
  const value = String(cond.value ?? '');
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      {total > 1 ? (
        <div className="flex items-center justify-between">
          <p className="text-footnote font-medium text-ink-2">Condition {n}</p>
          <button
            type="button"
            aria-label={`Remove condition ${n}`}
            onClick={onRemove}
            className="pressable relative grid size-8 place-items-center rounded-full text-ink-3 before:absolute before:-inset-1.5 hover:text-ink"
          >
            <Trash size={16} aria-hidden />
          </button>
        </div>
      ) : null}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2">
        <SelectField label="Field" aria-label={`Condition ${n} field`} value={cond.field} onChange={(e) => onChange({ field: e.target.value as RuleField })} options={FIELD_OPTIONS} />
        <SelectField label="Check" aria-label={`Condition ${n} check`} value={cond.op} onChange={(e) => onChange({ op: e.target.value as RuleOp })} options={opsForField(cond.field)} />
      </div>

      {cond.field === 'amount' ? (
        cond.op === 'between' && pair ? (
          <div className="grid grid-cols-2 gap-2">
            <AmountField label={`Min (${symbol})`} minor={Number(pair[0]) || 0} currency={currency} onChange={(lo) => onChange({ value: [lo, Number(pair[1]) || 0] })} />
            <AmountField label={`Max (${symbol})`} minor={Number(pair[1]) || 0} currency={currency} onChange={(hi) => onChange({ value: [Number(pair[0]) || 0, hi] })} />
          </div>
        ) : (
          <AmountField label={`Amount (${symbol})`} minor={Number(cond.value) || 0} currency={currency} onChange={(v) => onChange({ value: v })} />
        )
      ) : cond.field === 'source' ? (
        <SelectField label="Source" value={value} onChange={(e) => onChange({ value: e.target.value })} options={SOURCE_OPTIONS} />
      ) : cond.field === 'kind' ? (
        <SelectField label="Kind" value={value} onChange={(e) => onChange({ value: e.target.value })} options={KIND_OPTIONS} />
      ) : cond.field === 'account' ? (
        <SelectField label="Account" value={value} onChange={(e) => onChange({ value: e.target.value })} options={toOptions(accounts)} />
      ) : cond.field === 'mode' ? (
        <SelectField label="Payment mode" value={value} onChange={(e) => onChange({ value: e.target.value })} options={toOptions(modes)} />
      ) : cond.field === 'category' ? (
        <SelectField label="Category" value={value} onChange={(e) => onChange({ value: e.target.value })} options={toOptions(categories, { value: '', label: 'Uncategorised' })} />
      ) : (
        <TextField label="Text" value={value} onChange={(e) => onChange({ value: e.target.value })} placeholder="swiggy" autoComplete="off" autoCapitalize="none" enterKeyHint="done" />
      )}
    </div>
  );
}

export interface RuleEditorFormProps {
  initialRule?: Rule | null;
  onSaved?: (rule: Rule) => void;
  onDeleted?: () => void;
}

/** Mount it with a `key` per rule (and per opening): it starts from `initialRule` and owns its edits. */
export function RuleEditorForm({ initialRule, onSaved, onDeleted }: RuleEditorFormProps) {
  const accounts = useAccounts().filter((a) => !a.archived);
  const categories = useCategories().filter((c) => !c.archived && c.parent_id !== null);
  const modes = useModes().filter((m) => !m.archived);
  const transactions = useTransactions();
  const currency = useProfile()?.base_currency ?? 'INR';

  const [name, setName] = useState(initialRule?.name ?? '');
  const [match, setMatch] = useState<'all' | 'any'>(initialRule?.match ?? 'all');
  const [enabled, setEnabled] = useState<boolean>(initialRule?.enabled ?? true);
  const [conditions, setConditions] = useState<RuleCondition[]>(
    initialRule?.conditions?.length ? initialRule.conditions : [{ field: 'payee', op: 'contains', value: '' }],
  );
  const [categoryId, setCategoryId] = useState<string>(initialRule?.actions?.category_id ?? '');
  const [renamePayee, setRenamePayee] = useState<string>(initialRule?.actions?.payee ?? '');
  const [accountId, setAccountId] = useState<string>(initialRule?.actions?.account_id ?? '');
  const [modeId, setModeId] = useState<string>(initialRule?.actions?.mode_id ?? '');
  const [tagsInput, setTagsInput] = useState<string>((initialRule?.actions?.tags_add ?? []).join(', '));
  const [markReviewed, setMarkReviewed] = useState<boolean>(Boolean(initialRule?.actions?.mark_reviewed));
  const [excludeBudget, setExcludeBudget] = useState<boolean>(Boolean(initialRule?.actions?.exclude_from_budget));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const validConditions = useMemo(
    () =>
      conditions.filter((c) => {
        if (c.field === 'amount') {
          if (c.op === 'between') return Array.isArray(c.value) && Number(c.value[1]) > 0;
          return Number(c.value) > 0;
        }
        if (c.field === 'category') return true;
        return String(c.value ?? '').trim().length > 0;
      }),
    [conditions],
  );

  const matchingCount = useMemo(() => {
    if (validConditions.length === 0) return 0;
    const candidateRule = { enabled: true, deleted_at: null, match, conditions: validConditions };
    return transactions.filter((t) => {
      if (t.kind !== 'expense' && t.kind !== 'income') return false;
      return matchRule(candidateRule, {
        kind: t.kind,
        amount: t.amount,
        account_id: t.account_id,
        category_id: t.category_id,
        mode_id: t.mode_id,
        payee: t.payee ?? '',
        note: t.note ?? '',
        tags: t.tags,
        source: t.source,
        needs_review: t.needs_review,
        exclude_from_budget: t.exclude_from_budget,
      });
    }).length;
  }, [validConditions, match, transactions]);

  const updateCondition = (idx: number, change: Partial<RuleCondition>) => {
    setErrorMsg(null);
    setConditions((prev) =>
      prev.map((c, i) => {
        if (i !== idx) return c;
        const nextField = change.field ?? c.field;
        const allowedOps = opsForField(nextField);
        const nextOp = change.op ?? (allowedOps.some((o) => o.value === c.op) ? c.op : allowedOps[0].value);
        let nextVal = change.value !== undefined ? change.value : c.value;
        if (change.field && change.field !== c.field) {
          if (change.field === 'amount') nextVal = fromMajor(100, currency);
          else if (change.field === 'source') nextVal = 'sms';
          else if (change.field === 'kind') nextVal = 'expense';
          else if (change.field === 'account') nextVal = accounts[0]?.id ?? '';
          else if (change.field === 'mode') nextVal = modes[0]?.id ?? '';
          else nextVal = '';
        }
        if (nextField === 'amount' && nextOp === 'between' && !Array.isArray(nextVal)) {
          nextVal = [0, Number(nextVal) || fromMajor(500, currency)];
        }
        if (nextField === 'amount' && nextOp !== 'between' && Array.isArray(nextVal)) {
          nextVal = Number(nextVal[1]) || 0;
        }
        return { field: nextField, op: nextOp, value: nextVal };
      }),
    );
  };

  const handleSave = () => {
    if (validConditions.length === 0) {
      setErrorMsg('Add at least one condition with a value.');
      haptic('warning');
      return;
    }

    const tags = tagsInput
      .split(/[,;#\s]+/)
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    const actions: RuleActions = {};
    if (categoryId) actions.category_id = categoryId as UUID;
    if (renamePayee.trim()) actions.payee = renamePayee.trim();
    if (accountId) actions.account_id = accountId as UUID;
    if (modeId) actions.mode_id = modeId as UUID;
    if (tags.length > 0) actions.tags_add = tags;
    if (markReviewed) actions.mark_reviewed = true;
    if (excludeBudget) actions.exclude_from_budget = true;

    if (Object.keys(actions).length === 0) {
      setErrorMsg('Choose at least one thing to do when this rule matches.');
      haptic('warning');
      return;
    }

    const first = validConditions[0];
    const textValue = first && (first.field === 'payee' || first.field === 'note') ? String(first.value).trim() : '';
    const draft: RuleDraft = {
      id: initialRule?.id,
      name: name.trim() || textValue || 'Custom rule',
      match,
      conditions: validConditions,
      actions,
      enabled,
      priority: initialRule?.priority,
    };

    const saved = saveRule(draft);
    haptic('success');
    toast(initialRule?.id ? 'Rule saved' : 'Rule created');
    onSaved?.(saved);
  };

  const handleDelete = () => {
    if (!initialRule?.id) return;
    const id = initialRule.id;
    deleteRule(id);
    haptic('warning');
    toast('Rule deleted', { action: { label: 'Undo', run: () => undoDeleteRule(id) } });
    onDeleted?.();
  };

  const matchLine =
    validConditions.length === 0
      ? 'Add a value to see how many entries match.'
      : matchingCount === 0
        ? 'No existing entries match yet.'
        : `Matches ${plural(matchingCount, 'existing entry', 'existing entries')}.`;

  return (
    <div>
      <Section>
        <FieldRow label="Name">
          <InlineInput
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Swiggy and Zomato"
            maxLength={60}
            autoComplete="off"
            enterKeyHint="done"
          />
        </FieldRow>
      </Section>

      <Section title="When" footer={<span aria-live="polite">{matchLine}</span>}>
        <div className="divide-y-[0.5px] divide-hairline">
          {conditions.length > 1 ? (
            <div className="px-4 py-3">
              <Segmented<'all' | 'any'>
                label="Match"
                value={match}
                onChange={setMatch}
                options={[
                  { value: 'all', label: 'All of these' },
                  { value: 'any', label: 'Any of these' },
                ]}
              />
            </div>
          ) : null}
          {conditions.map((cond, idx) => (
            <ConditionEditor
              // Conditions have no id and can be removed from the middle; position is their identity here.
              key={idx}
              cond={cond}
              index={idx}
              total={conditions.length}
              currency={currency}
              accounts={accounts}
              categories={categories}
              modes={modes}
              onChange={(change) => updateCondition(idx, change)}
              onRemove={() => setConditions((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
            />
          ))}
          <button
            type="button"
            onClick={() => setConditions((prev) => [...prev, { field: 'payee', op: 'contains', value: '' }])}
            className="flex min-h-12 w-full items-center gap-2 px-4 text-body font-medium text-tint hover:bg-press/60 active:bg-press"
          >
            <Plus size={16} weight="bold" aria-hidden />
            Add a condition
          </button>
        </div>
      </Section>

      <Section title="Then" footer="A category you picked yourself is never overwritten.">
        <FieldRow label="Set category">
          <NativeSelect value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Leave as is</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </FieldRow>
        <FieldRow label="Clean up payee">
          <InlineInput value={renamePayee} onChange={(e) => setRenamePayee(e.target.value)} placeholder="Swiggy" maxLength={80} autoComplete="off" enterKeyHint="done" />
        </FieldRow>
        <FieldRow label="Set account">
          <NativeSelect value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Leave as is</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
        </FieldRow>
        <FieldRow label="Set mode">
          <NativeSelect value={modeId} onChange={(e) => setModeId(e.target.value)}>
            <option value="">Leave as is</option>
            {modes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </NativeSelect>
        </FieldRow>
        <FieldRow label="Add tags">
          <InlineInput value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} placeholder="food, delivery" autoComplete="off" autoCapitalize="none" enterKeyHint="done" />
        </FieldRow>
        <Row
          title="Mark as reviewed"
          subtitle="Skip the inbox for merchants you trust"
          accessory={<Switch checked={markReviewed} onChange={setMarkReviewed} label="Mark as reviewed" />}
        />
        <Row
          title="Exclude from budget"
          subtitle="Keep out of monthly spending"
          accessory={<Switch checked={excludeBudget} onChange={setExcludeBudget} label="Exclude from budget" />}
        />
      </Section>

      <Section>
        <Row
          title="Rule is on"
          subtitle="Runs on new captures and imports"
          accessory={<Switch checked={enabled} onChange={setEnabled} label="Rule is on" />}
        />
      </Section>

      <div className="section-gap flex flex-col gap-2">
        {errorMsg ? (
          <p role="alert" className="flex items-start gap-2 px-1 pb-1 text-subhead font-medium text-bad">
            <WarningCircle size={18} weight="fill" className="mt-px shrink-0" aria-hidden />
            {errorMsg}
          </p>
        ) : null}
        <Button variant="primary" size="lg" block onClick={handleSave}>
          {initialRule?.id ? 'Save changes' : 'Create rule'}
        </Button>
        {initialRule?.id ? (
          <Button variant="destructive-plain" block icon={<Trash size={17} aria-hidden />} onClick={handleDelete}>
            Delete rule
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export interface RuleSheetProps {
  open: boolean;
  onClose: () => void;
  rule?: Rule | null;
  onSaved?: (rule: Rule) => void;
}

export function RuleSheet({ open, onClose, rule, onSaved }: RuleSheetProps) {
  // Each opening starts a fresh form, so cancelled edits never come back.
  const [opening, setOpening] = useState(0);
  const [seen, setSeen] = useState(open);
  if (open !== seen) {
    setSeen(open);
    if (open) setOpening((n) => n + 1);
  }
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={rule?.id ? 'Edit rule' : 'New rule'}
      size="large"
      leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
    >
      <div className="px-4 pt-2 pb-6">
        <RuleEditorForm
          key={`${rule?.id ?? 'new'}-${opening}`}
          initialRule={rule}
          onSaved={(saved) => {
            onSaved?.(saved);
            onClose();
          }}
          onDeleted={onClose}
        />
      </div>
    </Sheet>
  );
}

export default RuleSheet;
