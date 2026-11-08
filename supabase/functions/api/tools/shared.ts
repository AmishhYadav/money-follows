// Shared helpers, user-scoped loaders, entity resolvers, and rules/dedupe adapter
// for the Money Follows MCP tools.

import { ToolError, type ToolContext } from '../toolkit.ts';
import { dedupeKey as coreDedupeKey, isDuplicate as coreIsDuplicate } from '../../_shared/core/dedupe.ts';
import { formatMoney, parseAmount } from '../../_shared/core/money.ts';
import { applyRules as coreApplyRules, matchRule as coreMatchRule, type RuleTarget } from '../../_shared/core/rules.ts';
import { looseIncludes } from '../../_shared/core/text.ts';
import { isLocalDate, zonedNow, zonedToUtc } from '../../_shared/core/dates.ts';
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
  Settlement,
  Share,
  Transaction,
  TransactionLine,
  TxnKind,
  TxnSource,
  TransactionKind,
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
  const page = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += page) {
    let q = ctx.admin
      .from(table)
      .select('*')
      .eq('user_id', ctx.userId)
      .is('deleted_at', null);
    if (orderCol !== 'id') {
      q = q.order(orderCol, { ascending });
    }
    const { data, error } = await q
      .order('id', { ascending: true })
      .range(from, from + page - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < page) break;
  }
  return out;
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

/** Reject writes whose amount units cannot be represented safely by the tool. */
export function requireAccountCurrency(account: Account, expected: Currency, label: string): void {
  if (account.currency !== expected) {
    throw new ToolError(
      `${label} uses ${account.currency}; Claude tools currently accept ${expected} amounts only. Choose an account in ${expected}.`,
    );
  }
}

/** Largest amount a tool accepts, in minor units (1e12 paise = 10 billion rupees). */
export const MAX_MINOR = 1e12;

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
    if (Math.abs(rawMinor) > MAX_MINOR) throw new ToolError(`"${minorKey}" is too large (limit ${MAX_MINOR} minor units).`);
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
  if (Math.abs(parsed) > MAX_MINOR) throw new ToolError(`"${label}" is too large (limit ${MAX_MINOR / 100} major units).`);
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
// Rules & dedupe adapters. Behavior is delegated to the shared core modules.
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

function toRuleTarget(candidate: RuleCandidate): RuleTarget | null {
  if (candidate.kind === 'transfer' || candidate.kind === 'adjustment') return null;
  return {
    ...candidate,
    kind: candidate.kind as TransactionKind,
    payee: candidate.payee ?? undefined,
    note: candidate.note ?? undefined,
  };
}

export function matchesRule(rule: Rule, tx: RuleCandidate): boolean {
  const target = toRuleTarget(tx);
  return target ? coreMatchRule(rule, target) : false;
}

export function applyRulesToCandidate<T extends RuleCandidate>(
  rules: readonly Rule[],
  candidate: T,
): { result: T; matchedRuleIds: string[] } {
  const target = toRuleTarget(candidate);
  if (!target) {
    return {
      result: { ...candidate, tags: [...(candidate.tags ?? [])] } as T,
      matchedRuleIds: [],
    };
  }
  const applied = coreApplyRules([...rules], target);
  return {
    result: {
      ...candidate,
      ...applied.target,
      payee: applied.target.payee ?? null,
      note: applied.target.note ?? null,
    } as T,
    matchedRuleIds: applied.matchedRuleIds,
  };
}

/**
 * Generates a deterministic deduplication key for a transaction.
 */
export function buildDedupeKey(input: {
  accountId: string | null;
  explicitKey?: string | null;
  date: LocalDate;
  kind: TxnKind;
  amount: Minor;
  payee?: string | null;
  note?: string | null;
  occurrence?: number;
}): string {
  const reference = input.explicitKey?.trim();
  return coreDedupeKey({
    // Prefix short references so the core's reference normalizer accepts them.
    bankRef: reference ? `mcp-${reference}` : null,
    accountId: input.accountId,
    amount: input.amount,
    direction: input.kind === 'adjustment' ? 'debit' : input.kind,
    date: input.date,
    payee: input.payee,
    note: input.note,
    occurrence: input.occurrence,
  });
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
    account_id: string | null;
    payee?: string | null;
    note?: string | null;
    occurrence?: number;
  },
): Transaction | null {
  const kind = candidate.kind === 'adjustment' ? undefined : candidate.kind;
  const suppressContentMatch = candidate.kind === 'adjustment';
  const coreCandidate = {
    dedupe_key: candidate.dedupe_key,
    date: candidate.date,
    kind,
    amount: candidate.amount,
    account_id: candidate.account_id,
    payee: suppressContentMatch ? null : candidate.payee,
    note: suppressContentMatch ? null : candidate.note,
  };

  const matchingRows = existing.filter((row) => coreIsDuplicate(coreCandidate, [row], timeZone));
  const exact = matchingRows.find((row) => row.dedupe_key === candidate.dedupe_key);
  if (exact) return exact;

  const occurrence = candidate.occurrence ?? 1;
  return matchingRows.length >= occurrence ? matchingRows[occurrence - 1] ?? null : null;
}
