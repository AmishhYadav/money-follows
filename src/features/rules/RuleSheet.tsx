import { useEffect, useMemo, useState } from 'react';
import { Card, Pill, SelectField, TextField, Button, Icon, useTransactions, Sheet } from '../capture/feature-ui';
import { Switch } from '@/ui/Controls';
import {
  useAccounts,
  useCategories,
  useModes,
} from '@/data/hooks';
import { matchRule } from '@core/rules';
import { formatMoney, parseAmount } from '@core/money';
import type {
  Rule,
  RuleActions,
  RuleCondition,
  RuleField,
  RuleOp,
  UUID,
} from '@core/types';
import { deleteRule, saveRule, type RuleDraft } from './data';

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

export interface RuleEditorFormProps {
  initialRule?: Rule | null;
  onSaved?: (rule: Rule) => void;
  onDeleted?: () => void;
  onCancel?: () => void;
}

export function RuleEditorForm({
  initialRule,
  onSaved,
  onDeleted,
  onCancel,
}: RuleEditorFormProps) {
  const accounts = useAccounts().filter((a) => !a.archived);
  const categories = useCategories().filter((c) => !c.archived && c.parent_id !== null);
  const modes = useModes().filter((m) => !m.archived);
  const transactions = useTransactions();

  const [name, setName] = useState(initialRule?.name ?? '');
  const [match, setMatch] = useState<'all' | 'any'>(initialRule?.match ?? 'all');
  const [enabled, setEnabled] = useState<boolean>(initialRule?.enabled ?? true);
  const [conditions, setConditions] = useState<RuleCondition[]>(
    initialRule?.conditions?.length
      ? initialRule.conditions
      : [{ field: 'payee', op: 'contains', value: '' }],
  );

  const [categoryId, setCategoryId] = useState<string>(
    initialRule?.actions?.category_id ?? '',
  );
  const [renamePayee, setRenamePayee] = useState<string>(
    initialRule?.actions?.payee ?? '',
  );
  const [accountId, setAccountId] = useState<string>(
    initialRule?.actions?.account_id ?? '',
  );
  const [modeId, setModeId] = useState<string>(
    initialRule?.actions?.mode_id ?? '',
  );
  const [tagsInput, setTagsInput] = useState<string>(
    (initialRule?.actions?.tags_add ?? []).join(', '),
  );
  const [markReviewed, setMarkReviewed] = useState<boolean>(
    Boolean(initialRule?.actions?.mark_reviewed),
  );
  const [excludeBudget, setExcludeBudget] = useState<boolean>(
    Boolean(initialRule?.actions?.exclude_from_budget),
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setName(initialRule?.name ?? '');
    setMatch(initialRule?.match ?? 'all');
    setEnabled(initialRule?.enabled ?? true);
    setConditions(
      initialRule?.conditions?.length
        ? initialRule.conditions
        : [{ field: 'payee', op: 'contains', value: '' }],
    );
    setCategoryId(initialRule?.actions?.category_id ?? '');
    setRenamePayee(initialRule?.actions?.payee ?? '');
    setAccountId(initialRule?.actions?.account_id ?? '');
    setModeId(initialRule?.actions?.mode_id ?? '');
    setTagsInput((initialRule?.actions?.tags_add ?? []).join(', '));
    setMarkReviewed(Boolean(initialRule?.actions?.mark_reviewed));
    setExcludeBudget(Boolean(initialRule?.actions?.exclude_from_budget));
    setErrorMsg(null);
  }, [initialRule]);

  const validConditions = useMemo(
    () =>
      conditions.filter((c) => {
        if (c.field === 'amount') {
          if (c.op === 'between') {
            return Array.isArray(c.value) && Number(c.value[1]) > 0;
          }
          return Number(c.value) > 0;
        }
        if (c.field === 'category') return true;
        return String(c.value ?? '').trim().length > 0;
      }),
    [conditions],
  );

  const matchingCount = useMemo(() => {
    if (validConditions.length === 0) return 0;
    const candidateRule = {
      enabled: true,
      deleted_at: null,
      match,
      conditions: validConditions,
    };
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

  const updateCondition = (idx: number, patch: Partial<RuleCondition>) => {
    setConditions((prev) =>
      prev.map((c, i) => {
        if (i !== idx) return c;
        const nextField = patch.field ?? c.field;
        const allowedOps = opsForField(nextField);
        const nextOp =
          patch.op ??
          (allowedOps.some((o) => o.value === c.op) ? c.op : allowedOps[0].value);
        let nextVal = patch.value !== undefined ? patch.value : c.value;
        if (patch.field && patch.field !== c.field) {
          if (patch.field === 'amount') nextVal = 10000;
          else if (patch.field === 'source') nextVal = 'sms';
          else if (patch.field === 'kind') nextVal = 'expense';
          else if (patch.field === 'account') nextVal = accounts[0]?.id ?? '';
          else if (patch.field === 'mode') nextVal = modes[0]?.id ?? '';
          else if (patch.field === 'category') nextVal = '';
          else nextVal = '';
        }
        if (nextField === 'amount' && nextOp === 'between' && !Array.isArray(nextVal)) {
          nextVal = [0, Number(nextVal) || 50000];
        }
        return { field: nextField, op: nextOp, value: nextVal };
      }),
    );
  };

  const addCondition = () => {
    setConditions((prev) => [...prev, { field: 'payee', op: 'contains', value: '' }]);
  };

  const removeCondition = (idx: number) => {
    setConditions((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const handleSave = () => {
    if (validConditions.length === 0) {
      setErrorMsg('Add at least one condition with a value.');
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
      setErrorMsg('Choose at least one action to perform when this rule matches.');
      return;
    }

    const autoName =
      name.trim() ||
      (validConditions[0]?.value ? `${String(validConditions[0].value)}` : 'Custom rule');

    const draft: RuleDraft = {
      id: initialRule?.id,
      name: autoName,
      match,
      conditions: validConditions,
      actions,
      enabled,
      priority: initialRule?.priority,
    };

    const saved = saveRule(draft);
    onSaved?.(saved);
  };

  const handleDelete = () => {
    if (!initialRule?.id) return;
    deleteRule(initialRule.id);
    onDeleted?.();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <TextField
        label="Rule name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. Swiggy & Zomato → Food"
      />

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>Conditions</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                onClick={() => setMatch('all')}
                style={{
                  padding: '4px 10px',
                  borderRadius: 'var(--r-pill)',
                  border: '1px solid var(--border-subtle)',
                  background: match === 'all' ? 'var(--accent-soft)' : 'var(--bg-sunken)',
                  color: match === 'all' ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                  fontSize: 'var(--text-xs)',
                  cursor: 'pointer',
                }}
              >
                Match all
              </button>
              <button
                type="button"
                onClick={() => setMatch('any')}
                style={{
                  padding: '4px 10px',
                  borderRadius: 'var(--r-pill)',
                  border: '1px solid var(--border-subtle)',
                  background: match === 'any' ? 'var(--accent-soft)' : 'var(--bg-sunken)',
                  color: match === 'any' ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                  fontSize: 'var(--text-xs)',
                  cursor: 'pointer',
                }}
              >
                Match any
              </button>
            </div>
          </div>

          {conditions.map((cond, idx) => {
            const ops = opsForField(cond.field);
            return (
              <div
                key={idx}
                style={{
                  padding: 10,
                  borderRadius: 'var(--r-md)',
                  background: 'var(--bg-sunken)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <div style={{ flex: 1 }}>
                    <SelectField
                      aria-label={`Condition ${idx + 1} field`}
                      value={cond.field}
                      onChange={(e) =>
                        updateCondition(idx, {
                          field: e.target.value as RuleField,
                        })
                      }
                      options={FIELD_OPTIONS}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <SelectField
                      aria-label={`Condition ${idx + 1} operator`}
                      value={cond.op}
                      onChange={(e) =>
                        updateCondition(idx, { op: e.target.value as RuleOp })
                      }
                      options={ops}
                    />
                  </div>
                  {conditions.length > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Remove condition"
                      onClick={() => removeCondition(idx)}
                    >
                      <Icon name="trash" size={15} />
                    </Button>
                  )}
                </div>

                {cond.field === 'amount' ? (
                  cond.op === 'between' && Array.isArray(cond.value) ? (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <TextField
                        label="Min (₹)"
                        inputMode="decimal"
                        value={formatMoney(Number(cond.value[0]) || 0, { currency: 'INR' }).replace(/^₹\s?/, '')}
                        onChange={(e) => {
                          const lo = parseAmount(e.target.value, 'INR') ?? 0;
                          const hi = Array.isArray(cond.value) ? Number(cond.value[1]) || 0 : 0;
                          updateCondition(idx, { value: [lo, hi] });
                        }}
                      />
                      <TextField
                        label="Max (₹)"
                        inputMode="decimal"
                        value={formatMoney(Number(cond.value[1]) || 0, { currency: 'INR' }).replace(/^₹\s?/, '')}
                        onChange={(e) => {
                          const lo = Array.isArray(cond.value) ? Number(cond.value[0]) || 0 : 0;
                          const hi = parseAmount(e.target.value, 'INR') ?? 0;
                          updateCondition(idx, { value: [lo, hi] });
                        }}
                      />
                    </div>
                  ) : (
                    <TextField
                      label="Amount (₹)"
                      inputMode="decimal"
                      value={formatMoney(Number(cond.value) || 0, { currency: 'INR' }).replace(/^₹\s?/, '')}
                      onChange={(e) =>
                        updateCondition(idx, {
                          value: parseAmount(e.target.value, 'INR') ?? 0,
                        })
                      }
                      placeholder="e.g. 100"
                    />
                  )
                ) : cond.field === 'source' ? (
                  <SelectField
                    aria-label="Transaction source"
                    value={String(cond.value)}
                    onChange={(e) => updateCondition(idx, { value: e.target.value })}
                    options={[
                      { value: 'sms', label: 'SMS capture' },
                      { value: 'shortcut', label: 'Shortcut' },
                      { value: 'import', label: 'CSV import' },
                      { value: 'manual', label: 'Manual entry' },
                      { value: 'claude', label: 'Claude' },
                    ]}
                  />
                ) : cond.field === 'kind' ? (
                  <SelectField
                    aria-label="Transaction kind"
                    value={String(cond.value)}
                    onChange={(e) => updateCondition(idx, { value: e.target.value })}
                    options={[
                      { value: 'expense', label: 'Expense' },
                      { value: 'income', label: 'Income' },
                    ]}
                  />
                ) : cond.field === 'account' ? (
                  <SelectField
                    aria-label="Account condition"
                    value={String(cond.value)}
                    onChange={(e) => updateCondition(idx, { value: e.target.value })}
                    options={accounts.map((a) => ({ value: a.id, label: a.name }))}
                  />
                ) : cond.field === 'mode' ? (
                  <SelectField
                    aria-label="Mode condition"
                    value={String(cond.value)}
                    onChange={(e) => updateCondition(idx, { value: e.target.value })}
                    options={modes.map((m) => ({ value: m.id, label: m.name }))}
                  />
                ) : cond.field === 'category' ? (
                  <SelectField
                    aria-label="Category condition"
                    value={String(cond.value)}
                    onChange={(e) => updateCondition(idx, { value: e.target.value })}
                    options={[
                      { value: '', label: 'Uncategorised' },
                      ...categories.map((c) => ({ value: c.id, label: c.name })),
                    ]}
                  />
                ) : (
                  <TextField
                    aria-label="Match text"
                    value={String(cond.value ?? '')}
                    onChange={(e) => updateCondition(idx, { value: e.target.value })}
                    placeholder="e.g. swiggy"
                  />
                )}
              </div>
            );
          })}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Button
              size="sm"
              variant="ghost"
              icon={<Icon name="plus" size={14} />}
              onClick={addCondition}
            >
              Add condition
            </Button>
            <Pill tone={matchingCount > 0 ? 'accent' : 'neutral'}>
              Matches {matchingCount} existing {matchingCount === 1 ? 'entry' : 'entries'}
            </Pill>
          </div>
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
            Actions (never overwrites a hand-picked category)
          </div>

          <SelectField
            label="Set category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            options={[
              { value: '', label: 'Leave unchanged' },
              ...categories.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />

          <TextField
            label="Clean up payee name"
            value={renamePayee}
            onChange={(e) => setRenamePayee(e.target.value)}
            placeholder="Optional canonical name (e.g. Swiggy)"
          />

          <div style={{ display: 'flex', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <SelectField
                label="Set account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                options={[
                  { value: '', label: 'Leave unchanged' },
                  ...accounts.map((a) => ({ value: a.id, label: a.name })),
                ]}
              />
            </div>
            <div style={{ flex: 1 }}>
              <SelectField
                label="Set payment mode"
                value={modeId}
                onChange={(e) => setModeId(e.target.value)}
                options={[
                  { value: '', label: 'Leave unchanged' },
                  ...modes.map((m) => ({ value: m.id, label: m.name })),
                ]}
              />
            </div>
          </div>

          <TextField
            label="Add tags"
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            placeholder="Comma-separated, e.g. food, delivery"
          />

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: 4,
            }}
          >
            <div>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>
                Mark as reviewed
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Skip the inbox for trusted recurring merchants
              </div>
            </div>
            <Switch
              checked={markReviewed}
              onChange={setMarkReviewed}
              label="Mark as reviewed"
            />
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>
                Exclude from budget
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Keep out of monthly spending totals
              </div>
            </div>
            <Switch
              checked={excludeBudget}
              onChange={setExcludeBudget}
              label="Exclude from budget"
            />
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>
                Rule enabled
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Run automatically on new captures and imports
              </div>
            </div>
            <Switch checked={enabled} onChange={setEnabled} label="Rule enabled" />
          </div>
        </div>
      </Card>

      {errorMsg && (
        <div
          role="alert"
          style={{ color: 'var(--neg-ink)', fontSize: 'var(--text-xs)' }}
        >
          {errorMsg}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {initialRule?.id ? (
          <Button variant="danger" size="sm" onClick={handleDelete}>
            Delete rule
          </Button>
        ) : (
          <span />
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          {onCancel && (
            <Button variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button variant="primary" onClick={handleSave}>
            {initialRule?.id ? 'Save changes' : 'Create rule'}
          </Button>
        </div>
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
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={rule?.id ? 'Edit rule' : 'New rule'}
      size="lg"
    >
      <RuleEditorForm
        initialRule={rule}
        onCancel={onClose}
        onSaved={(saved) => {
          onSaved?.(saved);
          onClose();
        }}
        onDeleted={onClose}
      />
    </Sheet>
  );
}

export default RuleSheet;
