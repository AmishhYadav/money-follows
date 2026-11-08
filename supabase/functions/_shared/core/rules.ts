// Categorisation rules engine: condition matching, action application, batch preview, and payee memory.
// Pure TypeScript — zero I/O, runs identically in browser, Vitest, and Deno.

import type {
  Minor,
  Payee,
  Rule,
  RuleActions,
  RuleCondition,
  Transaction,
  TransactionKind,
  TransactionSource,
  UUID,
} from './types.ts';
import { fold } from './text.ts';

export interface RuleTarget {
  id?: UUID;
  kind?: TransactionKind;
  amount: Minor;
  account_id?: UUID | null;
  category_id?: UUID | null;
  mode_id?: UUID | null;
  payee?: string;
  note?: string;
  tags?: string[];
  source?: TransactionSource;
  needs_review?: boolean;
  exclude_from_budget?: boolean;
  /** Optional explicit flag indicating the user picked `category_id` manually. */
  manual_category?: boolean;
}

export interface AppliedRuleResult<T extends RuleTarget = RuleTarget> {
  target: T;
  matchedRuleIds: UUID[];
  changedFields: (keyof RuleActions | 'needs_review')[];
}

export interface RuleBatchChange {
  transaction: Transaction;
  before: Partial<Transaction>;
  after: Partial<Transaction>;
  matchedRuleIds: UUID[];
}

function getStringField(target: RuleTarget, field: RuleCondition['field']): string {
  switch (field) {
    case 'payee':
      return fold(target.payee ?? '');
    case 'note':
      return fold(target.note ?? '');
    case 'account':
      return (target.account_id ?? '').toLowerCase();
    case 'mode':
      return (target.mode_id ?? '').toLowerCase();
    case 'source':
      return (target.source ?? '').toLowerCase();
    case 'kind':
      return (target.kind ?? '').toLowerCase();
    case 'category':
      return (target.category_id ?? '').toLowerCase();
    default:
      return '';
  }
}

/**
 * Evaluates a single `RuleCondition` against a transaction-like target.
 */
export function matchCondition(cond: RuleCondition, target: RuleTarget): boolean {
  if (cond.field === 'amount') {
    const amt = Math.abs(Number(target.amount) || 0);
    if (cond.op === 'between') {
      if (!Array.isArray(cond.value) || cond.value.length < 2) return false;
      const lo = Math.min(Number(cond.value[0]), Number(cond.value[1]));
      const hi = Math.max(Number(cond.value[0]), Number(cond.value[1]));
      return amt >= lo && amt <= hi;
    }
    const val = Number(cond.value);
    if (!Number.isFinite(val)) return false;
    switch (cond.op) {
      case 'gt':
        return amt > val;
      case 'lt':
        return amt < val;
      case 'equals':
      case 'is':
        return amt === val;
      default:
        return false;
    }
  }

  const haystack = getStringField(target, cond.field);
  const rawVal = Array.isArray(cond.value) ? String(cond.value[0] ?? '') : String(cond.value ?? '');
  const needle =
    cond.field === 'payee' || cond.field === 'note' ? fold(rawVal) : rawVal.trim().toLowerCase();

  // Special case: `category is ""` or `category is "uncategorised"` matches null/empty category
  if (
    cond.field === 'category' &&
    (cond.op === 'is' || cond.op === 'equals') &&
    (needle === '' || needle === 'null' || needle === 'none' || needle === 'uncategorised')
  ) {
    return !target.category_id;
  }

  if (!needle) return false;

  switch (cond.op) {
    case 'contains':
      return haystack.includes(needle);
    case 'equals':
    case 'is':
      return haystack === needle;
    case 'starts_with':
      return haystack.startsWith(needle);
    case 'ends_with':
      return haystack.endsWith(needle);
    default:
      return false;
  }
}

/**
 * Checks if a `Rule` matches a transaction-like target.
 * Disabled or soft-deleted rules, or rules with zero conditions, never match.
 */
export function matchRule(
  rule: Pick<Rule, 'enabled' | 'deleted_at' | 'match' | 'conditions'>,
  target: RuleTarget,
): boolean {
  if (!rule.enabled || rule.deleted_at) return false;
  if (!Array.isArray(rule.conditions) || rule.conditions.length === 0) return false;

  if (rule.match === 'any') {
    return rule.conditions.some((c) => matchCondition(c, target));
  }
  return rule.conditions.every((c) => matchCondition(c, target));
}

/**
 * Sorts rules deterministically by ascending `priority` (lower number = higher priority),
 * breaking ties by `id`.
 */
export function sortRules<T extends Pick<Rule, 'priority' | 'id'>>(rules: T[]): T[] {
  return [...rules].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return (a.id ?? '').localeCompare(b.id ?? '');
  });
}

/**
 * Applies a single rule's `actions` to `target`, returning a new shallow copy and the list of changed fields.
 * Never overwrites a category that was already set on the target (`category_id != null` or `manual_category === true`).
 */
export function applyRuleActions<T extends RuleTarget>(
  actions: RuleActions,
  target: T,
  opts: { hadInitialCategory?: boolean } = {},
): { next: T; changedFields: (keyof RuleActions | 'needs_review')[] } {
  const next: T = { ...target };
  const changed: (keyof RuleActions | 'needs_review')[] = [];

  const categoryLocked =
    Boolean(opts.hadInitialCategory) ||
    Boolean(target.manual_category) ||
    (target.category_id !== null && target.category_id !== undefined && target.category_id !== '');

  if (actions.category_id && !categoryLocked && next.category_id !== actions.category_id) {
    next.category_id = actions.category_id;
    changed.push('category_id');
  }

  if (typeof actions.payee === 'string' && actions.payee.trim() !== '') {
    const clean = actions.payee.trim();
    if (next.payee !== clean) {
      next.payee = clean;
      changed.push('payee');
    }
  }

  if (Array.isArray(actions.tags_add) && actions.tags_add.length > 0) {
    const currentTags = Array.isArray(next.tags) ? [...next.tags] : [];
    let added = false;
    for (const rawTag of actions.tags_add) {
      const t = rawTag.trim().replace(/^#/, '').toLowerCase();
      if (t && !currentTags.includes(t)) {
        currentTags.push(t);
        added = true;
      }
    }
    if (added) {
      next.tags = currentTags;
      changed.push('tags_add');
    }
  }

  if (actions.mode_id && !next.mode_id) {
    next.mode_id = actions.mode_id;
    changed.push('mode_id');
  }

  if (actions.account_id && !next.account_id) {
    next.account_id = actions.account_id;
    changed.push('account_id');
  }

  if (
    typeof actions.exclude_from_budget === 'boolean' &&
    Boolean(next.exclude_from_budget) !== actions.exclude_from_budget
  ) {
    next.exclude_from_budget = actions.exclude_from_budget;
    changed.push('exclude_from_budget');
  }

  if (actions.mark_reviewed === true && next.needs_review !== false) {
    next.needs_review = false;
    changed.push('mark_reviewed');
  }

  return { next, changedFields: changed };
}

/**
 * Evaluates all active rules in priority order against `target`.
 * Never overwrites a category the user set by hand (`target.category_id != null`).
 * Also avoids overwriting a category set by an earlier higher-priority rule in the same pass.
 */
export function applyRules<T extends RuleTarget>(
  rules: Rule[],
  target: T,
): AppliedRuleResult<T> {
  const ordered = sortRules(rules.filter((r) => r.enabled && !r.deleted_at));
  const hadInitialCategory =
    Boolean(target.manual_category) ||
    (target.category_id !== null && target.category_id !== undefined && target.category_id !== '');

  let current: T = { ...target };
  const matchedRuleIds: UUID[] = [];
  const allChanged = new Set<keyof RuleActions | 'needs_review'>();

  for (const rule of ordered) {
    if (matchRule(rule, current)) {
      matchedRuleIds.push(rule.id);
      const { next, changedFields } = applyRuleActions(rule.actions, current, {
        hadInitialCategory: hadInitialCategory || Boolean(current.category_id),
      });
      current = next;
      for (const f of changedFields) allChanged.add(f);
    }
  }

  return {
    target: current,
    matchedRuleIds,
    changedFields: Array.from(allChanged),
  };
}

/**
 * Computes a dry-run preview of applying `rules` across existing transactions.
 * Only returns transactions where at least one field will actually change,
 * and never overwrites a category already set on a transaction.
 */
export function previewRuleBatch(rules: Rule[], transactions: Transaction[]): RuleBatchChange[] {
  const changes: RuleBatchChange[] = [];

  for (const txn of transactions) {
    if (txn.deleted_at || txn.kind === 'transfer' || txn.kind === 'adjustment') continue;
    // Adjustment rows are not rule targets. Keep the type assertion local to this
    // boundary after excluding them; Transaction.kind deliberately includes the
    // adjustment-only storage kind while RuleTarget does not.
    const res = applyRules(rules, {
      id: txn.id,
      kind: txn.kind as TransactionKind,
      amount: txn.amount,
      account_id: txn.account_id,
      category_id: txn.category_id,
      mode_id: txn.mode_id,
      payee: txn.payee ?? '',
      note: txn.note ?? '',
      tags: txn.tags,
      source: txn.source,
      needs_review: txn.needs_review,
      exclude_from_budget: txn.exclude_from_budget,
    });
    if (res.matchedRuleIds.length === 0 || res.changedFields.length === 0) continue;

    const before: Partial<Transaction> = {};
    const after: Partial<Transaction> = {};

    if (res.target.category_id !== txn.category_id) {
      before.category_id = txn.category_id;
      after.category_id = res.target.category_id;
    }
    // The rule engine works on strings, so a null payee went in as ''. Compare like with like: an
    // untouched null payee is not a change, and a real change keeps null as the "before".
    if ((res.target.payee ?? '') !== (txn.payee ?? '')) {
      before.payee = txn.payee;
      after.payee = res.target.payee;
    }
    if (res.target.mode_id !== txn.mode_id) {
      before.mode_id = txn.mode_id;
      after.mode_id = res.target.mode_id;
    }
    if (res.target.account_id !== txn.account_id) {
      before.account_id = txn.account_id;
      after.account_id = res.target.account_id;
    }
    if (res.target.exclude_from_budget !== txn.exclude_from_budget) {
      before.exclude_from_budget = txn.exclude_from_budget;
      after.exclude_from_budget = res.target.exclude_from_budget;
    }
    if (res.target.needs_review !== txn.needs_review) {
      before.needs_review = txn.needs_review;
      after.needs_review = res.target.needs_review;
    }
    const tagsBefore = (txn.tags ?? []).join(',');
    const tagsAfter = (res.target.tags ?? []).join(',');
    if (tagsBefore !== tagsAfter) {
      before.tags = [...(txn.tags ?? [])];
      after.tags = [...(res.target.tags ?? [])];
    }

    if (Object.keys(after).length > 0) {
      changes.push({
        transaction: txn,
        before,
        after,
        matchedRuleIds: res.matchedRuleIds,
      });
    }
  }

  return changes;
}

/**
 * Looks up a payee in the user's payee memory (`payees` table) by exact folded name, or by a name/alias of 3+ characters appearing as whole words.
 */
export function matchPayeeMemory(
  payees: Pick<Payee, 'id' | 'name' | 'aliases' | 'category_id' | 'mode_id' | 'deleted_at'>[],
  rawPayeeOrNote: string,
): Pick<Payee, 'id' | 'name' | 'aliases' | 'category_id' | 'mode_id'> | null {
  const needle = fold(rawPayeeOrNote);
  if (!needle) return null;

  // Whole-token match: "ola" matches "ola cabs" but never "coca cola zero". Names and aliases
  // shorter than 3 characters are too ambiguous to match inside a longer phrase (an exact match is fine).
  const needleTokens = ` ${needle.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
  const containsWhole = (candidate: string): boolean => {
    const tokens = candidate.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
    return tokens.length >= 3 && needleTokens.includes(` ${tokens} `);
  };

  for (const p of payees) {
    if (p.deleted_at) continue;
    const pf = fold(p.name);
    if (pf && (pf === needle || containsWhole(pf))) {
      return p;
    }
    for (const alias of p.aliases ?? []) {
      const af = fold(alias);
      if (af.length >= 2 && (af === needle || containsWhole(af))) {
        return p;
      }
    }
  }
  return null;
}
