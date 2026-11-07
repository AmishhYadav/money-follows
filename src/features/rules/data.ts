// Store mutations, human-readable summaries, and batch rule application.

import { useDB, put, putAll, patch, remove, restore, rowBase, type TableRow } from '@/data/store';
import { previewRuleBatch, sortRules, type RuleBatchChange } from '@core/rules';
import { formatMoney } from '@core/money';
import type { Account, Category, PaymentMode, Rule, RuleActions, RuleCondition, Transaction, UUID } from '@core/types';

export interface RuleDraft {
  id?: UUID;
  name: string;
  match: 'all' | 'any';
  conditions: RuleCondition[];
  actions: RuleActions;
  priority?: number;
  enabled?: boolean;
}

const liveRules = () => Object.values(useDB.getState().rows.rules).filter((rule) => !rule.deleted_at);

export function saveRule(draft: RuleDraft): Rule {
  const state = useDB.getState();
  const existing = draft.id ? state.rows.rules[draft.id] : undefined;
  const now = new Date().toISOString();
  const maxPriority = liveRules().reduce((max, rule) => Math.max(max, rule.priority), 0);
  const common = {
    name: draft.name.trim().slice(0, 60) || 'Untitled rule',
    match: draft.match,
    conditions: draft.conditions,
    actions: draft.actions,
    priority: draft.priority ?? existing?.priority ?? maxPriority + 10,
    enabled: draft.enabled ?? existing?.enabled ?? true,
    applied_count: existing?.applied_count ?? 0,
    updated_at: now,
  };
  if (existing) {
    patch('rules', existing.id, common);
    return { ...existing, ...common };
  }
  const next: Rule = { ...rowBase(), ...common, created_at: now };
  put('rules', next);
  return next;
}

export function toggleRuleEnabled(id: UUID, enabled?: boolean): void {
  const existing = useDB.getState().rows.rules[id];
  if (!existing || existing.deleted_at) return;
  patch('rules', id, { enabled: enabled ?? !existing.enabled });
}

export function moveRulePriority(id: UUID, direction: 'up' | 'down'): void {
  const ordered = sortRules(liveRules());
  const index = ordered.findIndex((rule) => rule.id === id);
  const swapIndex = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || swapIndex < 0 || swapIndex >= ordered.length) return;
  const changed = [...ordered];
  [changed[index], changed[swapIndex]] = [changed[swapIndex], changed[index]];
  const entries: Array<['rules', Rule]> = changed.flatMap((rule, i) => {
    const priority = (i + 1) * 10;
    return rule.priority === priority ? [] : [['rules', { ...rule, priority }] as ['rules', Rule]];
  });
  putAll(entries as Parameters<typeof putAll>[0]);
}

export function deleteRule(id: UUID): void {
  remove('rules', id);
}

export function undoDeleteRule(id: UUID): void {
  restore('rules', id);
}

export function computeRulePreview(rulesToRun?: Rule[]): RuleBatchChange[] {
  const state = useDB.getState();
  const rules = (rulesToRun ?? Object.values(state.rows.rules)).filter((rule) => rule.enabled && !rule.deleted_at);
  const transactions = Object.values(state.rows.transactions).filter((txn) => !txn.deleted_at);
  return previewRuleBatch(rules, transactions);
}

export function commitRuleBatch(changes: RuleBatchChange[]): number {
  if (!changes.length) return 0;
  const state = useDB.getState();
  const ruleCounts = new Map<UUID, number>();
  for (const change of changes) for (const id of change.matchedRuleIds) ruleCounts.set(id, (ruleCounts.get(id) ?? 0) + 1);
  const entries: Array<['transactions', Transaction] | ['rules', Rule]> = [];
  const now = new Date().toISOString();
  for (const change of changes) {
    entries.push(['transactions', { ...change.transaction, ...change.after, updated_at: now }]);
  }
  for (const [id, delta] of ruleCounts) {
    const rule = state.rows.rules[id];
    if (rule) entries.push(['rules', { ...rule, applied_count: rule.applied_count + delta, updated_at: now }]);
  }
  putAll(entries as Parameters<typeof putAll>[0]);
  return changes.length;
}

export function describeCondition(
  condition: RuleCondition,
  lookup: { accounts?: Account[]; categories?: Category[]; modes?: PaymentMode[]; currency?: string } = {},
): string {
  const currency = lookup.currency ?? 'INR';
  if (condition.field === 'amount') {
    if (condition.op === 'between' && Array.isArray(condition.value)) {
      return `amount between ${formatMoney(Number(condition.value[0]) || 0, { currency })} and ${formatMoney(Number(condition.value[1]) || 0, { currency })}`;
    }
    const amount = formatMoney(Number(condition.value) || 0, { currency });
    const op = condition.op === 'gt' ? '>' : condition.op === 'lt' ? '<' : '=';
    return `amount ${op} ${amount}`;
  }
  if (condition.field === 'account') return `account is ${lookup.accounts?.find((a) => a.id === condition.value)?.name ?? String(condition.value)}`;
  if (condition.field === 'category') return `category is ${lookup.categories?.find((c) => c.id === condition.value)?.name ?? (condition.value ? String(condition.value) : 'uncategorised')}`;
  if (condition.field === 'mode') return `mode is ${lookup.modes?.find((m) => m.id === condition.value)?.name ?? String(condition.value)}`;
  const words: Record<string, string> = { contains: 'contains', equals: 'is', is: 'is', starts_with: 'starts with', ends_with: 'ends with' };
  return `${condition.field} ${words[condition.op] ?? condition.op} "${String(condition.value)}"`;
}

export function describeActions(
  actions: RuleActions,
  lookup: { accounts?: Account[]; categories?: Category[]; modes?: PaymentMode[] } = {},
): string[] {
  const out: string[] = [];
  if (actions.category_id) out.push(`Category → ${lookup.categories?.find((c) => c.id === actions.category_id)?.name ?? 'Selected'}`);
  if (actions.payee) out.push(`Payee → ${actions.payee}`);
  if (actions.account_id) out.push(`Account → ${lookup.accounts?.find((a) => a.id === actions.account_id)?.name ?? 'Selected'}`);
  if (actions.mode_id) out.push(`Mode → ${lookup.modes?.find((m) => m.id === actions.mode_id)?.name ?? 'Selected'}`);
  if (actions.tags_add?.length) out.push(`Add ${actions.tags_add.map((tag) => `#${tag}`).join(' ')}`);
  if (actions.mark_reviewed) out.push('Mark reviewed');
  if (actions.exclude_from_budget) out.push('Exclude from budget');
  return out;
}
