// Shared helpers, user-scoped loaders, entity resolvers, and rules/dedupe adapter
// for the Money Follows MCP tools.

import { ToolError, type ToolContext } from '../toolkit.ts';
import { formatMoney, parseAmount } from '../../_shared/core/money.ts';
import { looseIncludes, payeeKey } from '../../_shared/core/text.ts';
import { isLocalDate, localDateOf, zonedNow, zonedToUtc } from '../../_shared/core/dates.ts';
import type {
  Account,
  Budget,
  BudgetOverride,
  Category,
  Currency,
  Goal,
  GoalMove,
  Group,
  GroupMember,
  Insight,
  Loan,
  LocalDate,
  Minor,
  Payee,
  PaymentMode,
  Person,
  Profile,
  Recurring,
  Rule,
  RuleActions,
  RuleCondition,
  Settlement,
  Share,
  Transaction,
  TransactionLine,
  TxnKind,
  TxnSource,
} from '../../_shared/core/types.ts';

export interface UserDataset {
  profile: Profile;
  currency: Currency;
  timeZone: string;
  today: LocalDate;
  accounts: Account[];
  categories: Category[];
  modes: PaymentMode[];
  people: Person[];
  groups: Group[];
  groupMembers: GroupMember[];
  payees: Payee[];
  transactions: Transaction[];
  lines: TransactionLine[];
  shares: Share[];
  settlements: Settlement[];
  budgets: Budget[];
  budgetOverrides: BudgetOverride[];
  goals: Goal[];
  goalMoves: GoalMove[];
  recurrings: Recurring[];
  loans: Loan[];
  rules: Rule[];
  insights: Insight[];
}

export const fold = (s: string | null | undefined): string =>
  s ? s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim() : '';

const DEFAULT_PROFILE = (userId: string): Profile => ({
  id: userId,
  display_name: null,
  timezone: 'Asia/Kolkata',
  base_currency: 'INR',
  number_format: 'indian',
  month_start_day: 1,
  week_start: 1,
  upi_id: null,
  upi_name: null,
  settings: {},
  onboarded_at: null,
});

async function selectUserRows<T>(
  ctx: ToolContext,
  table: string,
  orderCol = 'created_at',
  ascending = true,
): Promise<T[]> {
  const { data, error } = await ctx.admin
    .from(table)
    .select('*')
    .eq('user_id', ctx.userId)
    .is('deleted_at', null)
    .order(orderCol, { ascending });
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data ?? []) as T[];
}

export async function loadProfile(ctx: ToolContext): Promise<{
  profile: Profile;
  currency: Currency;
  timeZone: string;
  today: LocalDate;
}> {
  const { data, error } = await ctx.admin
    .from('profiles')
    .select('*')
    .eq('id', ctx.userId)
    .maybeSingle();
  if (error) throw new Error(`profiles: ${error.message}`);
  const profile = (data as Profile | null) ?? DEFAULT_PROFILE(ctx.userId);
  const currency = profile.base_currency || 'INR';
  const timeZone = profile.timezone || 'Asia/Kolkata';
  const today = zonedNow(timeZone).date;
  return { profile, currency, timeZone, today };
}

export async function loadUserDataset(ctx: ToolContext): Promise<UserDataset> {
  const [
    { profile, currency, timeZone, today },
    accounts,
    categories,
    modes,
    people,
    groups,
    groupMembers,
    payees,
    transactions,
    lines,
    shares,
    settlements,
    budgets,
    budgetOverrides,
    goals,
    goalMoves,
    recurrings,
    loans,
    rules,
    insights,
  ] = await Promise.all([
    loadProfile(ctx),
    selectUserRows<Account>(ctx, 'accounts', 'position', true),
    selectUserRows<Category>(ctx, 'categories', 'position', true),
    selectUserRows<PaymentMode>(ctx, 'payment_modes', 'position', true),
    selectUserRows<Person>(ctx, 'people', 'name', true),
    selectUserRows<Group>(ctx, 'groups', 'name', true),
    selectUserRows<GroupMember>(ctx, 'group_members', 'created_at', true),
    selectUserRows<Payee>(ctx, 'payees', 'use_count', false),
    selectUserRows<Transaction>(ctx, 'transactions', 'occurred_at', false),
    selectUserRows<TransactionLine>(ctx, 'transaction_lines', 'position', true),
    selectUserRows<Share>(ctx, 'shares', 'created_at', true),
    selectUserRows<Settlement>(ctx, 'settlements', 'occurred_at', false),
    selectUserRows<Budget>(ctx, 'budgets', 'starts_on', true),
    selectUserRows<BudgetOverride>(ctx, 'budget_overrides', 'period_start', false),
    selectUserRows<Goal>(ctx, 'goals', 'position', true),
    selectUserRows<GoalMove>(ctx, 'goal_moves', 'occurred_at', false),
    selectUserRows<Recurring>(ctx, 'recurrings', 'next_due', true),
    selectUserRows<Loan>(ctx, 'loans', 'start_date', false),
    selectUserRows<Rule>(ctx, 'rules', 'priority', true),
    selectUserRows<Insight>(ctx, 'insights', 'created_at', false),
  ]);

  return {
    profile,
    currency,
    timeZone,
    today,
    accounts,
    categories,
    modes,
    people,
    groups,
    groupMembers,
    payees,
    transactions,
    lines,
    shares,
    settlements,
    budgets,
    budgetOverrides,
    goals,
    goalMoves,
    recurrings,
    loans,
    rules,
    insights,
  };
}

export function optDate(v: unknown, field: string): LocalDate | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !isLocalDate(v.trim())) {
    throw new ToolError(`"${field}" must be a YYYY-MM-DD date.`);
  }
  return v.trim();
}

export function dateToOccurredAt(date: LocalDate, timeZone: string): string {
  return zonedToUtc(date, '12:00', timeZone).toISOString();
}

/**
 * Parse a money input at the tool boundary.
 * Supports:
 * - `minorKey` (e.g. `amount_minor`): integer minor units (paise, 100 = ₹1.00)
 * - `majorKey` (e.g. `amount`): major currency units as number or string (e.g. 450, "450.50", "₹1,200"),
 *   converted to integer minor units via `parseAmount`.
 */
export function readMoneyInput(
  a: Record<string, unknown>,
  majorKey: string,
  minorKey: string,
  opts: {
    required?: boolean;
    allowZero?: boolean;
    allowNegative?: boolean;
    currency?: Currency;
    label?: string;
  } = {},
): Minor | undefined {
  const label = opts.label ?? majorKey;
  const currency = opts.currency ?? 'INR';
  const rawMinor = a[minorKey];
  if (rawMinor !== undefined && rawMinor !== null) {
    if (typeof rawMinor !== 'number' || !Number.isInteger(rawMinor) || !Number.isFinite(rawMinor)) {
      throw new ToolError(`"${minorKey}" must be an integer in minor units (paise, 100 = 1.00).`);
    }
    if (!opts.allowNegative && rawMinor < 0) {
      throw new ToolError(`"${minorKey}" cannot be negative.`);
    }
    if (!opts.allowZero && rawMinor === 0) {
      throw new ToolError(`"${minorKey}" must be greater than zero.`);
    }
    return rawMinor;
  }

  const rawMajor = a[majorKey];
  if (rawMajor === undefined || rawMajor === null || rawMajor === '') {
    if (opts.required) {
      throw new ToolError(
        `"${label}" is required (pass ${majorKey} in major units like 450.50, or ${minorKey} in integer paise).`,
      );
    }
    return undefined;
  }

  if (typeof rawMajor !== 'number' && typeof rawMajor !== 'string') {
    throw new ToolError(`"${label}" must be a number or string (e.g. 450 or "450.50").`);
  }
  if (typeof rawMajor === 'number' && !Number.isFinite(rawMajor)) {
    throw new ToolError(`"${label}" must be a finite number.`);
  }

  const parsed = parseAmount(String(rawMajor), currency);
  if (parsed === null) {
    throw new ToolError(`"${label}" (${String(rawMajor)}) is not a valid amount.`);
  }
  if (!opts.allowNegative && parsed < 0) {
    throw new ToolError(`"${label}" cannot be negative.`);
  }
  if (!opts.allowZero && parsed === 0) {
    throw new ToolError(`"${label}" must be greater than zero.`);
  }
  return parsed;
}

export function fmtMoney(minor: Minor, currency: Currency = 'INR'): string {
  return formatMoney(minor, { currency });
}

export function resolveCategory(
  categories: readonly Category[],
  ref: string | null | undefined,
  preferredKind?: 'expense' | 'income',
): Category | null {
  if (!ref || !ref.trim()) return null;
  const trimmed = ref.trim();
  const byId = categories.find((c) => c.id === trimmed);
  if (byId) return byId;

  const key = fold(trimmed);
  const pool = preferredKind
    ? [
        ...categories.filter((c) => c.kind === preferredKind),
        ...categories.filter((c) => c.kind !== preferredKind),
      ]
    : categories;

  const exact = pool.find((c) => fold(c.name) === key || fold(c.system_key) === key);
  if (exact) return exact;

  const parts = trimmed.split(/[>/]/).map((s) => fold(s)).filter(Boolean);
  if (parts.length === 2) {
    const childMatch = pool.find((c) => fold(c.name) === parts[1]);
    if (childMatch) return childMatch;
  }

  const partial = pool.find((c) => looseIncludes(c.name, trimmed) || looseIncludes(trimmed, c.name));
  return partial ?? null;
}

export function resolveAccount(
  accounts: readonly Account[],
  ref: string | null | undefined,
  defaultAccountId?: string | null,
): Account | null {
  if (ref && ref.trim()) {
    const trimmed = ref.trim();
    const byId = accounts.find((a) => a.id === trimmed);
    if (byId) return byId;
    const key = fold(trimmed);
    const exact = accounts.find((a) => fold(a.name) === key);
    if (exact) return exact;
    const partial = accounts.find(
      (a) => looseIncludes(a.name, trimmed) || looseIncludes(trimmed, a.name),
    );
    if (partial) return partial;
    throw new ToolError(
      `Account "${trimmed}" was not found. Available accounts: ${accounts.map((a) => `${a.name} (${a.id})`).join(', ') || 'none'}.`,
    );
  }
  if (defaultAccountId) {
    const def = accounts.find((a) => a.id === defaultAccountId && !a.archived);
    if (def) return def;
  }
  return accounts.find((a) => !a.archived) ?? accounts[0] ?? null;
}

export function resolveMode(
  modes: readonly PaymentMode[],
  ref: string | null | undefined,
  defaultModeId?: string | null,
): PaymentMode | null {
  if (ref && ref.trim()) {
    const trimmed = ref.trim();
    const byId = modes.find((m) => m.id === trimmed);
    if (byId) return byId;
    const key = fold(trimmed);
    const exact = modes.find((m) => fold(m.name) === key || fold(m.key) === key);
    if (exact) return exact;
    const partial = modes.find((m) => looseIncludes(m.name, trimmed));
    if (partial) return partial;
  }
  if (defaultModeId) {
    const def = modes.find((m) => m.id === defaultModeId && !m.archived);
    if (def) return def;
  }
  return null;
}

export function resolvePerson(
  people: readonly Person[],
  ref: string | null | undefined,
): Person | null {
  if (!ref || !ref.trim()) return null;
  const trimmed = ref.trim();
  const byId = people.find((p) => p.id === trimmed);
  if (byId) return byId;
  const key = fold(trimmed.replace(/^@/, ''));
  const exact = people.find((p) => fold(p.name) === key);
  if (exact) return exact;
  return people.find((p) => looseIncludes(p.name, key)) ?? null;
}

export function resolveGroup(
  groups: readonly Group[],
  ref: string | null | undefined,
): Group | null {
  if (!ref || !ref.trim()) return null;
  const trimmed = ref.trim();
  const byId = groups.find((g) => g.id === trimmed);
  if (byId) return byId;
  const key = fold(trimmed);
  const exact = groups.find((g) => fold(g.name) === key);
  if (exact) return exact;
  return groups.find((g) => looseIncludes(g.name, key)) ?? null;
}

// ---------------------------------------------------------------------------
// Rules & Dedupe adapter (coordinates with Agent G's rules.ts / dedupe.ts seam)
// ---------------------------------------------------------------------------

export interface RuleCandidate {
  kind: TxnKind;
  amount: Minor;
  payee: string | null;
  note?: string | null;
  source?: TxnSource;
  category_id?: string | null;
  mode_id?: string | null;
  account_id?: string | null;
  tags?: string[];
  exclude_from_budget?: boolean;
  needs_review?: boolean;
}

export function evaluateRuleCondition(cond: RuleCondition, tx: RuleCandidate): boolean {
  const { field, op, value } = cond;

  if (field === 'amount') {
    const amt = Math.abs(tx.amount);
    if (op === 'gt' && typeof value === 'number') return amt > value;
    if (op === 'lt' && typeof value === 'number') return amt < value;
    if (op === 'between' && Array.isArray(value) && value.length === 2) {
      const [lo, hi] = value;
      return amt >= Math.min(lo, hi) && amt <= Math.max(lo, hi);
    }
    if ((op === 'equals' || op === 'is') && typeof value === 'number') return amt === value;
    return false;
  }

  if (field === 'kind' || field === 'source' || field === 'account' || field === 'mode' || field === 'category') {
    const raw =
      field === 'kind'
        ? tx.kind
        : field === 'source'
          ? tx.source
          : field === 'account'
            ? tx.account_id
            : field === 'mode'
              ? tx.mode_id
              : tx.category_id;
    const actual = fold(String(raw ?? ''));
    const target = fold(String(value ?? ''));
    return op === 'equals' || op === 'is' ? actual === target : actual.includes(target);
  }

  const rawField = field === 'payee' ? (tx.payee ?? '') : field === 'note' ? (tx.note ?? '') : '';
  const hay = fold(rawField);
  const needle = fold(String(value ?? ''));
  if (!needle) return false;

  switch (op) {
    case 'contains':
      return hay.includes(needle);
    case 'equals':
    case 'is':
      return hay === needle;
    case 'starts_with':
      return hay.startsWith(needle);
    case 'ends_with':
      return hay.endsWith(needle);
    default:
      return false;
  }
}

export function matchesRule(rule: Rule, tx: RuleCandidate): boolean {
  if (!rule.enabled || !rule.conditions || rule.conditions.length === 0) return false;
  if (rule.match === 'any') {
    return rule.conditions.some((c) => evaluateRuleCondition(c, tx));
  }
  return rule.conditions.every((c) => evaluateRuleCondition(c, tx));
}

export function applyRulesToCandidate<T extends RuleCandidate>(
  rules: readonly Rule[],
  candidate: T,
): { result: T; matchedRuleIds: string[] } {
  const sorted = [...rules]
    .filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority);

  const out: T = {
    ...candidate,
    tags: [...(candidate.tags ?? [])],
  };
  const matchedRuleIds: string[] = [];

  for (const rule of sorted) {
    if (!matchesRule(rule, out)) continue;
    matchedRuleIds.push(rule.id);
    const act: RuleActions = rule.actions ?? {};
    if (act.category_id && !out.category_id) out.category_id = act.category_id;
    if (act.payee) out.payee = act.payee;
    if (act.mode_id && !out.mode_id) out.mode_id = act.mode_id;
    if (act.account_id && !out.account_id) out.account_id = act.account_id;
    if (typeof act.exclude_from_budget === 'boolean') {
      out.exclude_from_budget = act.exclude_from_budget;
    }
    if (act.mark_reviewed === true) {
      out.needs_review = false;
    }
    if (Array.isArray(act.tags_add) && act.tags_add.length > 0) {
      const tagSet = new Set(out.tags ?? []);
      for (const t of act.tags_add) {
        const clean = fold(t).replace(/^#/, '');
        if (clean) tagSet.add(clean);
      }
      out.tags = [...tagSet];
    }
  }

  return { result: out, matchedRuleIds };
}

/**
 * Generates a deterministic deduplication key for a transaction.
 */
export function buildDedupeKey(input: {
  explicitKey?: string | null;
  date: LocalDate;
  kind: TxnKind;
  amount: Minor;
  payee: string;
  occurrence?: number;
}): string {
  if (input.explicitKey && input.explicitKey.trim()) {
    return `ref:${fold(input.explicitKey.trim())}`;
  }
  const pk = payeeKey(input.payee) || 'unknown';
  const occ = input.occurrence && input.occurrence > 1 ? `#${input.occurrence}` : '';
  return `tx:${input.date}:${input.kind}:${Math.abs(input.amount)}:${pk}${occ}`;
}

/**
 * Checks whether an incoming transaction duplicates an existing live transaction.
 */
export function findExistingDuplicate(
  existing: readonly Transaction[],
  timeZone: string,
  candidate: {
    dedupe_key: string;
    date: LocalDate;
    kind: TxnKind;
    amount: Minor;
    payee: string;
    occurrence?: number;
  },
): Transaction | null {
  const byKey = existing.find((t) => !t.deleted_at && t.dedupe_key === candidate.dedupe_key);
  if (byKey) return byKey;

  const pk = payeeKey(candidate.payee);
  if (!pk) return null;

  const sameFingerprint = existing.filter(
    (t) =>
      !t.deleted_at &&
      localDateOf(t.occurred_at, timeZone) === candidate.date &&
      t.kind === candidate.kind &&
      Math.abs(t.amount) === Math.abs(candidate.amount) &&
      payeeKey(t.payee ?? '') === pk,
  );

  const occ = candidate.occurrence ?? 1;
  if (sameFingerprint.length >= occ) {
    return sameFingerprint[occ - 1] ?? sameFingerprint[0] ?? null;
  }
  return null;
}
