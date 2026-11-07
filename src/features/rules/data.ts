// Store mutations, human-readable summaries, and undoable batch application for categorisation rules.

import { store, newId } from '@/data/store';
import { previewRuleBatch, sortRules, type RuleBatchChange } from '@core/rules';
import { formatMoney } from '@core/money';
import type {
  Account,
  Category,
  PaymentMode,
  Rule,
  RuleActions,
  RuleCondition,
  Transaction,
  UUID,
} from '@core/types';

export interface RuleDraft {
  id?: UUID;
  name: string;
  match: 'all' | 'any';
  conditions: RuleCondition[];
  actions: RuleActions;
  priority?: number;
  enabled?: boolean;
}

export function saveRule(draft: RuleDraft): Rule {
  const s = store.getState();
  const existing = draft.id ? s.rules.find((r) => r.id === draft.id) : undefined;
  const now = new Date().toISOString();
  const maxPriority = s.rules
    .filter((r) => !r.deleted_at)
    .reduce((max, r) => Math.max(max, r.priority ?? 0), 0);

  const next: Rule = {
    id: existing?.id ?? draft.id ?? newId(),
    user_id:
      existing?.user_id ?? s.profile?.id ?? ('00000000-0000-0000-0000-000000000000' as UUID),
    name: draft.name.trim().slice(0, 60) || 'Untitled rule',
    match: draft.match,
    conditions: draft.conditions,
    actions: draft.actions,
    priority: draft.priority ?? existing?.priority ?? maxPriority + 10,
    enabled: draft.enabled ?? existing?.enabled ?? true,
    applied_count: existing?.applied_count ?? 0,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    deleted_at: null,
  };

  const snapshot = existing ? { ...existing } : null;
  store.upsert('rules', next, {
    label: existing ? `Updated rule "${next.name}"` : `Created rule "${next.name}"`,
    undo: () => {
      if (snapshot) store.upsert('rules', snapshot);
      else store.softDelete('rules', next.id);
    },
  });

  return next;
}

export function toggleRuleEnabled(id: UUID, enabled?: boolean): void {
  const existing = store.getState().rules.find((r) => r.id === id);
  if (!existing) return;
  const nextEnabled = enabled ?? !existing.enabled;
  const prev = { ...existing };
  store.upsert(
    'rules',
    {
      ...existing,
      enabled: nextEnabled,
      updated_at: new Date().toISOString(),
    },
    {
      label: `${nextEnabled ? 'Enabled' : 'Paused'} rule "${existing.name}"`,
      undo: () => store.upsert('rules', prev),
    },
  );
}

export function moveRulePriority(id: UUID, direction: 'up' | 'down'): void {
  const active = sortRules(store.getState().rules.filter((r) => !r.deleted_at));
  const idx = active.findIndex((r) => r.id === id);
  if (idx < 0) return;
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= active.length) return;

  const now = new Date().toISOString();
  const reordered = [...active];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(swapIdx, 0, moved);

  const before = active.map((r) => ({ ...r }));
  store.batch(
    () => {
      reordered.forEach((rule, i) => {
        const newPriority = (i + 1) * 10;
        if (rule.priority !== newPriority) {
          store.upsert('rules', {
            ...rule,
            priority: newPriority,
            updated_at: now,
          });
        }
      });
    },
    {
      label: `Reordered rule "${moved.name}"`,
      undo: () => {
        store.batch(() => {
          for (const prev of before) {
            store.upsert('rules', prev);
          }
        });
      },
    },
  );
}

export function deleteRule(id: UUID): void {
  const existing = store.getState().rules.find((r) => r.id === id);
  if (!existing) return;
  const snapshot = { ...existing };
  store.softDelete('rules', id, {
    label: `Deleted rule "${existing.name}"`,
    undo: () => store.upsert('rules', snapshot),
  });
}

/**
 * Computes the preview of transactions that `rulesToRun` will update.
 */
export function computeRulePreview(rulesToRun?: Rule[]): RuleBatchChange[] {
  const s = store.getState();
  const activeRules = (rulesToRun ?? s.rules).filter((r) => r.enabled && !r.deleted_at);
  return previewRuleBatch(activeRules, s.transactions);
}

/**
 * Applies a previewed batch of rule changes as one single undoable store transaction.
 */
export function commitRuleBatch(changes: RuleBatchChange[]): number {
  if (changes.length === 0) return 0;
  const s = store.getState();
  const now = new Date().toISOString();

  const txnSnapshots: Transaction[] = changes.map((c) => ({ ...c.transaction }));
  const ruleCounts = new Map<UUID, number>();
  for (const c of changes) {
    for (const rId of c.matchedRuleIds) {
      ruleCounts.set(rId, (ruleCounts.get(rId) ?? 0) + 1);
    }
  }
  const ruleSnapshots: Rule[] = [];
  for (const rId of ruleCounts.keys()) {
    const r = s.rules.find((x) => x.id === rId);
    if (r) ruleSnapshots.push({ ...r });
  }

  store.batch(
    () => {
      for (const change of changes) {
        store.upsert('transactions', {
          ...change.transaction,
          ...change.after,
          updated_at: now,
        });
      }
      for (const [rId, delta] of ruleCounts.entries()) {
        const r = store.getState().rules.find((x) => x.id === rId);
        if (r) {
          store.upsert('rules', {
            ...r,
            applied_count: (r.applied_count ?? 0) + delta,
            updated_at: now,
          });
        }
      }
    },
    {
      label: `Applied rules to ${changes.length} ${changes.length === 1 ? 'entry' : 'entries'}`,
      undo: () => {
        store.batch(() => {
          for (const snap of txnSnapshots) {
            store.upsert('transactions', snap);
          }
          for (const rSnap of ruleSnapshots) {
            store.upsert('rules', rSnap);
          }
        });
      },
    },
  );

  return changes.length;
}

export function describeCondition(
  c: RuleCondition,
  lookup: {
    accounts?: Account[];
    categories?: Category[];
    modes?: PaymentMode[];
    currency?: string;
  } = {},
): string {
  const currency = lookup.currency ?? 'INR';
  if (c.field === 'amount') {
    if (c.op === 'between' && Array.isArray(c.value)) {
      const a = formatMoney(Number(c.value[0]) || 0, { currency });
      const b = formatMoney(Number(c.value[1]) || 0, { currency });
      return `amount between ${a} and ${b}`;
    }
    const amt = formatMoney(Number(c.value) || 0, { currency });
    const opLabel = c.op === 'gt' ? '>' : c.op === 'lt' ? '<' : '=';
    return `amount ${opLabel} ${amt}`;
  }
  if (c.field === 'account') {
    const acct = lookup.accounts?.find((a) => a.id === c.value);
    return `account is ${acct?.name ?? String(c.value)}`;
  }
  if (c.field === 'category') {
    const cat = lookup.categories?.find((catItem) => catItem.id === c.value);
    return `category is ${cat?.name ?? (c.value ? String(c.value) : 'uncategorised')}`;
  }
  if (c.field === 'mode') {
    const mode = lookup.modes?.find((m) => m.id === c.value);
    return `mode is ${mode?.name ?? String(c.value)}`;
  }
  const opWords: Record<string, string> = {
    contains: 'contains',
    equals: 'is',
    is: 'is',
    starts_with: 'starts with',
    ends_with: 'ends with',
  };
  return `${c.field} ${opWords[c.op] ?? c.op} "${String(c.value)}"`;
}

export function describeActions(
  actions: RuleActions,
  lookup: {
    accounts?: Account[];
    categories?: Category[];
    modes?: PaymentMode[];
  } = {},
): string[] {
  const parts: string[] = [];
  if (actions.category_id) {
    const cat = lookup.categories?.find((c) => c.id === actions.category_id);
    parts.push(`Category → ${cat?.name ?? 'Selected'}`);
  }
  if (actions.payee) {
    parts.push(`Payee → ${actions.payee}`);
  }
  if (actions.account_id) {
    const acct = lookup.accounts?.find((a) => a.id === actions.account_id);
    parts.push(`Account → ${acct?.name ?? 'Selected'}`);
  }
  if (actions.mode_id) {
    const mode = lookup.modes?.find((m) => m.id === actions.mode_id);
    parts.push(`Mode → ${mode?.name ?? 'Selected'}`);
  }
  if (actions.tags_add && actions.tags_add.length > 0) {
    parts.push(`Add ${actions.tags_add.map((t) => `#${t}`).join(' ')}`);
  }
  if (actions.mark_reviewed) {
    parts.push('Mark reviewed');
  }
  if (actions.exclude_from_budget) {
    parts.push('Exclude from budget');
  }
  return parts;
}
