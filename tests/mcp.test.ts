import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateBudgets,
  indexSpend,
  pinsForChange,
} from '../supabase/functions/_shared/core/budget.ts';
import { localDateOf, periodOf } from '../supabase/functions/_shared/core/dates.ts';
import { goalProgress } from '../supabase/functions/_shared/core/goals.ts';
import {
  accountBalances,
  incomeOf,
  linesByTxn,
} from '../supabase/functions/_shared/core/ledger.ts';
import { netWorth, ratesFromTransactions } from '../supabase/functions/_shared/core/networth.ts';
import { owedTotals, personBalances } from '../supabase/functions/_shared/core/people.ts';
import {
  firstDueFrom,
  monthlyCost,
  yearlyCost,
} from '../supabase/functions/_shared/core/recurrence.ts';
import {
  buildBooks,
  cashFlow,
  comparePeriods,
  groupReport,
  recap,
  spendingByCategory,
  subscriptionsPerYear,
  yearReview,
} from '../supabase/functions/_shared/core/reports.ts';
import { groupByDay, searchTransactions, totalsOf } from '../supabase/functions/_shared/core/search.ts';
import {
  draftShares,
  ME,
  myShareOf,
  type SplitDraft,
} from '../supabase/functions/_shared/core/splits.ts';
import type {
  Account,
  Budget,
  BudgetOverride,
  Category,
  Goal,
  Group,
  Insight,
  LocalDate,
  PaymentMode,
  Person,
  Profile,
  Recurring,
  Rule,
  Share,
  Transaction,
} from '../supabase/functions/_shared/core/types.ts';

// Mock `../_shared/server.ts` so Deno's `npm:@supabase/supabase-js@2` import is not needed in Vitest.
vi.mock('../supabase/functions/_shared/server.ts', () => {
  const corsHeaders: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': 'mcp-session-id, mcp-protocol-version',
  };

  function json(data: unknown, init: ResponseInit = {}): Response {
    return new Response(JSON.stringify(data), {
      ...init,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...corsHeaders,
        ...(init.headers ?? {}),
      },
    });
  }

  function preflight(req: Request): Response | null {
    return req.method === 'OPTIONS'
      ? new Response(null, { status: 204, headers: corsHeaders })
      : null;
  }

  async function sha256Hex(input: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  return {
    corsHeaders,
    json,
    preflight,
    sha256Hex,
    adminClient: () => {
      throw new Error('Use serveMcp(req, fakeAdmin) in tests');
    },
  };
});

import { SERVER_INFO, SERVER_INSTRUCTIONS, serveMcp, TOOLS } from '../supabase/functions/api/mcp.ts';

type Row = Record<string, unknown>;

class FakeQueryBuilder implements PromiseLike<{ data: any; error: any }> {
  private filters: Array<(row: Row) => boolean> = [];
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: any = null;
  private conflictCols: string[] = [];
  private expectSingle = false;
  private expectMaybeSingle = false;
  private rangeFrom?: number;
  private rangeTo?: number;

  constructor(
    private readonly db: FakePostgrest,
    private readonly table: string,
  ) {}

  select(_cols = '*'): this {
    return this;
  }

  insert(rows: Row | Row[]): this {
    this.op = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  update(patch: Row): this {
    this.op = 'update';
    this.payload = patch;
    return this;
  }

  upsert(rows: Row | Row[], opts?: { onConflict?: string }): this {
    this.op = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.conflictCols = (opts?.onConflict ?? 'id')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return this;
  }

  delete(): this {
    this.op = 'delete';
    this.db.deleteCalls += 1;
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push((r) => r[col] === val);
    return this;
  }

  in(col: string, vals: unknown[]): this {
    const set = new Set(vals);
    this.filters.push((r) => set.has(r[col]));
    return this;
  }

  is(col: string, val: unknown): this {
    this.filters.push((r) => (r[col] ?? null) === val);
    return this;
  }

  order(_col: string, _opts?: { ascending?: boolean }): this {
    return this;
  }

  limit(_n: number): this {
    return this;
  }

  range(from: number, to: number): this {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  maybeSingle(): this {
    this.expectMaybeSingle = true;
    return this;
  }

  single(): this {
    this.expectSingle = true;
    return this;
  }

  private execute(): { data: any; error: any } {
    const list = this.db.table(this.table);
    const matches = (r: Row) => this.filters.every((fn) => fn(r));

    if (this.op === 'insert') {
      const inserted: Row[] = [];
      for (const item of this.payload as Row[]) {
        const copy: Row = {
          id: (item.id as string) ?? crypto.randomUUID(),
          created_at: (item.created_at as string) ?? '2026-03-18T10:00:00.000Z',
          updated_at: (item.updated_at as string) ?? '2026-03-18T10:00:00.000Z',
          deleted_at: item.deleted_at ?? null,
          ...item,
        };
        list.push(copy);
        inserted.push(copy);
      }
      if (this.expectSingle || this.expectMaybeSingle) {
        return { data: inserted[0] ?? null, error: null };
      }
      return { data: inserted, error: null };
    }

    if (this.op === 'update') {
      const updated: Row[] = [];
      for (const row of list) {
        if (matches(row)) {
          Object.assign(row, this.payload);
          updated.push(row);
        }
      }
      if (this.expectSingle || this.expectMaybeSingle) {
        return { data: updated[0] ?? null, error: null };
      }
      return { data: updated, error: null };
    }

    if (this.op === 'upsert') {
      const out: Row[] = [];
      for (const item of this.payload as Row[]) {
        const existing = list.find((r) =>
          this.conflictCols.every((c) => r[c] !== undefined && r[c] === item[c]),
        );
        if (existing) {
          Object.assign(existing, item);
          out.push(existing);
        } else {
          const copy: Row = {
            id: (item.id as string) ?? crypto.randomUUID(),
            created_at: (item.created_at as string) ?? '2026-03-18T10:00:00.000Z',
            updated_at: (item.updated_at as string) ?? '2026-03-18T10:00:00.000Z',
            deleted_at: item.deleted_at ?? null,
            ...item,
          };
          list.push(copy);
          out.push(copy);
        }
      }
      if (this.expectSingle || this.expectMaybeSingle) {
        return { data: out[0] ?? null, error: null };
      }
      return { data: out, error: null };
    }

    let found = list.filter(matches).map((r) => ({ ...r }));
    if (this.rangeFrom !== undefined && this.rangeTo !== undefined) {
      found = found.slice(this.rangeFrom, this.rangeTo + 1);
    }
    if (this.expectMaybeSingle) {
      return { data: found[0] ?? null, error: null };
    }
    if (this.expectSingle) {
      return found.length > 0
        ? { data: found[0], error: null }
        : { data: null, error: { message: 'Row not found' } };
    }
    return { data: found, error: null };
  }

  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

class FakePostgrest {
  tables: Record<string, Row[]> = {};
  deleteCalls = 0;

  table(name: string): Row[] {
    if (!this.tables[name]) this.tables[name] = [];
    return this.tables[name];
  }

  from(name: string): FakeQueryBuilder {
    return new FakeQueryBuilder(this, name);
  }
}

async function sha256HexNode(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const VALID_KEY_A = 'mfc_testConnectorKeyForUserA_1234567890';
const VALID_KEY_B = 'mfc_testConnectorKeyForUserB_0987654321';
const SHORTCUT_KEY_A = 'mfs_testShortcutKeyForUserA_1234567890';

const CAT_FOOD_ID = 'ca000000-0000-4000-8000-000000000001';
const CAT_DINING_ID = 'ca000000-0000-4000-8000-000000000002';
const CAT_GROCERY_ID = 'ca000000-0000-4000-8000-000000000003';
const CAT_SALARY_ID = 'ca000000-0000-4000-8000-000000000004';
const ACC_HDFC_ID = 'ac000000-0000-4000-8000-000000000001';
const ACC_CARD_ID = 'ac000000-0000-4000-8000-000000000002';
const MODE_UPI_ID = 'mo000000-0000-4000-8000-000000000001';
const PERSON_AARAV_ID = 'pe000000-0000-4000-8000-000000000001';
const PERSON_PRIYA_ID = 'pe000000-0000-4000-8000-000000000002';
const GROUP_GOA_ID = 'gr000000-0000-4000-8000-000000000001';

async function seedFakeDb(): Promise<FakePostgrest> {
  const db = new FakePostgrest();
  const hashA = await sha256HexNode(VALID_KEY_A);
  const hashB = await sha256HexNode(VALID_KEY_B);
  const hashShortcut = await sha256HexNode(SHORTCUT_KEY_A);

  db.tables.access_tokens = [
    {
      id: 'tok-a',
      user_id: USER_A,
      kind: 'connector',
      token_hash: hashA,
      label: 'Claude',
      last_used_at: null,
      created_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'tok-b',
      user_id: USER_B,
      kind: 'connector',
      token_hash: hashB,
      label: 'Claude B',
      last_used_at: null,
      created_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'tok-s',
      user_id: USER_A,
      kind: 'shortcut',
      token_hash: hashShortcut,
      label: 'iOS Shortcut',
      last_used_at: null,
      created_at: '2026-03-01T00:00:00.000Z',
    },
  ];

  const profileA: Profile = {
    id: USER_A,
    display_name: 'Alice',
    timezone: 'Asia/Kolkata',
    base_currency: 'INR',
    number_format: 'indian',
    month_start_day: 1,
    week_start: 1,
    upi_id: null,
    upi_name: null,
    settings: {
      default_account_id: ACC_HDFC_ID,
      default_mode_id: MODE_UPI_ID,
    },
    onboarded_at: '2026-01-01T00:00:00.000Z',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-03-01T00:00:00.000Z',
  };

  const profileB: Profile = {
    ...profileA,
    id: USER_B,
    display_name: 'Bob',
  };

  db.tables.profiles = [profileA as unknown as Row, profileB as unknown as Row];

  const categories: Category[] = [
    {
      id: CAT_FOOD_ID,
      user_id: USER_A,
      parent_id: null,
      kind: 'expense',
      name: 'Food & Drink',
      system_key: 'food',
      icon: 'ForkKnife',
      color: 'orange',
      budget_type: 'flexible',
      position: 1,
      archived: false,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: CAT_DINING_ID,
      user_id: USER_A,
      parent_id: CAT_FOOD_ID,
      kind: 'expense',
      name: 'Dining Out',
      system_key: 'dining',
      icon: 'Hamburger',
      color: 'orange',
      budget_type: 'flexible',
      position: 2,
      archived: false,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: CAT_GROCERY_ID,
      user_id: USER_A,
      parent_id: CAT_FOOD_ID,
      kind: 'expense',
      name: 'Groceries',
      system_key: 'groceries',
      icon: 'ShoppingCart',
      color: 'green',
      budget_type: 'flexible',
      position: 3,
      archived: false,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: CAT_SALARY_ID,
      user_id: USER_A,
      parent_id: null,
      kind: 'income',
      name: 'Salary',
      system_key: 'salary',
      icon: 'Briefcase',
      color: 'green',
      budget_type: 'fixed',
      position: 1,
      archived: false,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.categories = categories as unknown as Row[];

  const accounts: Account[] = [
    {
      id: ACC_HDFC_ID,
      user_id: USER_A,
      name: 'HDFC Savings',
      type: 'bank',
      currency: 'INR',
      opening_balance: 10_000_000, // ₹1,00,000.00
      opening_date: '2026-01-01',
      credit_limit: null,
      statement_day: null,
      due_day: null,
      institution: null,
      last4: null,
      icon: 'Bank',
      color: 'blue',
      default_mode_id: MODE_UPI_ID,
      include_in_net_worth: true,
      archived: false,
      position: 1,
      note: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: ACC_CARD_ID,
      user_id: USER_A,
      name: 'ICICI Credit Card',
      type: 'credit_card',
      currency: 'INR',
      opening_balance: 0,
      opening_date: '2026-01-01',
      credit_limit: 20_000_000,
      statement_day: 15,
      due_day: 5,
      institution: null,
      last4: null,
      icon: 'CreditCard',
      color: 'purple',
      default_mode_id: null,
      include_in_net_worth: true,
      archived: false,
      position: 2,
      note: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.accounts = accounts as unknown as Row[];

  const modes: PaymentMode[] = [
    {
      id: MODE_UPI_ID,
      user_id: USER_A,
      key: 'upi',
      name: 'UPI',
      icon: 'Lightning',
      position: 1,
      archived: false,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.payment_modes = modes as unknown as Row[];

  const people: Person[] = [
    {
      id: PERSON_AARAV_ID,
      user_id: USER_A,
      name: 'Aarav',
      phone: null,
      upi_id: null,
      color: 'indigo',
      emoji: null,
      note: null,
      archived: false,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: PERSON_PRIYA_ID,
      user_id: USER_A,
      name: 'Priya',
      phone: null,
      upi_id: null,
      color: 'pink',
      emoji: null,
      note: null,
      archived: false,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.people = people as unknown as Row[];

  const groups: Group[] = [
    {
      id: GROUP_GOA_ID,
      user_id: USER_A,
      name: 'Goa Trip',
      kind: 'trip',
      emoji: '🏝️',
      color: 'teal',
      default_Currency: 'INR',
      simplify_debts: true,
      archived: false,
      note: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    } as unknown as Group,
  ];
  db.tables.groups = groups as unknown as Row[];
  db.tables.group_members = [
    {
      id: 'gm-1',
      user_id: USER_A,
      group_id: GROUP_GOA_ID,
      person_id: PERSON_AARAV_ID,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: 'gm-2',
      user_id: USER_A,
      group_id: GROUP_GOA_ID,
      person_id: PERSON_PRIYA_ID,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];

  const budgets: Budget[] = [
    {
      id: 'bu-overall',
      user_id: USER_A,
      category_id: null,
      amount: 5_000_000, // ₹50,000.00
      rollover: false,
      starts_on: '2026-01-01',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: 'bu-food',
      user_id: USER_A,
      category_id: CAT_FOOD_ID,
      amount: 1_500_000, // ₹15,000.00
      rollover: false,
      starts_on: '2026-01-01',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.budgets = budgets as unknown as Row[];
  db.tables.budget_overrides = [] as BudgetOverride[] as unknown as Row[];

  const transactions: Transaction[] = [
    {
      id: 'tx-salary-mar',
      user_id: USER_A,
      kind: 'income',
      amount: 12_000_000, // ₹1,20,000.00
      currency: 'INR',
      fx_rate: 1,
      amount_base: 12_000_000,
      account_id: ACC_HDFC_ID,
      to_account_id: null,
      to_amount: null,
      category_id: CAT_SALARY_ID,
      payee_id: null,
      payee: 'Acme Corp',
      mode_id: null,
      occurred_at: '2026-03-01T06:30:00.000Z',
      note: 'March salary',
      tags: ['salary'],
      status: 'cleared',
      needs_review: false,
      source: 'manual',
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      exclude_from_budget: false,
      dedupe_key: null,
      meta: {},
      created_at: '2026-03-01T06:30:00.000Z',
      updated_at: '2026-03-01T06:30:00.000Z',
      deleted_at: null,
    },
    {
      id: 'tx-dining-1',
      user_id: USER_A,
      kind: 'expense',
      amount: 120_000, // ₹1,200.00 total, my_share ₹600.00
      currency: 'INR',
      fx_rate: 1,
      amount_base: 120_000,
      account_id: ACC_HDFC_ID,
      to_account_id: null,
      to_amount: null,
      category_id: CAT_DINING_ID,
      payee_id: null,
      payee: 'Blue Tokai',
      mode_id: MODE_UPI_ID,
      occurred_at: '2026-03-10T06:30:00.000Z',
      note: 'Brunch with Aarav',
      tags: ['coffee', 'trip'],
      status: 'cleared',
      needs_review: false,
      source: 'manual',
      recurring_id: null,
      goal_id: null,
      group_id: GROUP_GOA_ID,
      paid_by_person_id: null,
      my_share: 60_000,
      exclude_from_budget: false,
      dedupe_key: null,
      meta: {},
      created_at: '2026-03-10T06:30:00.000Z',
      updated_at: '2026-03-10T06:30:00.000Z',
      deleted_at: null,
    },
    {
      id: 'tx-uncat-1',
      user_id: USER_A,
      kind: 'expense',
      amount: 45_000, // ₹450.00
      currency: 'INR',
      fx_rate: 1,
      amount_base: 45_000,
      account_id: ACC_HDFC_ID,
      to_account_id: null,
      to_amount: null,
      category_id: null,
      payee_id: null,
      payee: 'Swiggy Instamart',
      mode_id: MODE_UPI_ID,
      occurred_at: '2026-03-15T06:30:00.000Z',
      note: 'Late night snacks',
      tags: [],
      status: 'cleared',
      needs_review: true,
      source: 'sms',
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      exclude_from_budget: false,
      dedupe_key: 'sms-1',
      meta: {},
      created_at: '2026-03-15T06:30:00.000Z',
      updated_at: '2026-03-15T06:30:00.000Z',
      deleted_at: null,
    },
    // User B's private transaction (must never leak to User A)
    {
      id: 'tx-user-b',
      user_id: USER_B,
      kind: 'expense',
      amount: 999_900,
      currency: 'INR',
      fx_rate: 1,
      amount_base: 999_900,
      account_id: ACC_HDFC_ID,
      to_account_id: null,
      to_amount: null,
      category_id: null,
      payee_id: null,
      payee: 'Secret User B Merchant',
      mode_id: null,
      occurred_at: '2026-03-15T06:30:00.000Z',
      note: 'Confidential',
      tags: [],
      status: 'cleared',
      needs_review: false,
      source: 'manual',
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      exclude_from_budget: false,
      dedupe_key: null,
      meta: {},
      created_at: '2026-03-15T06:30:00.000Z',
      updated_at: '2026-03-15T06:30:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.transactions = transactions as unknown as Row[];
  db.tables.transaction_lines = [];

  const shares: Share[] = [
    {
      id: 'sh-1',
      user_id: USER_A,
      transaction_id: 'tx-dining-1',
      person_id: PERSON_AARAV_ID,
      amount: 60_000, // ₹600.00 owed by Aarav
      created_at: '2026-03-10T10:00:00.000Z',
      updated_at: '2026-03-10T10:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.shares = shares as unknown as Row[];
  db.tables.settlements = [];

  const recurrings: Recurring[] = [
    {
      id: 'rec-netflix',
      user_id: USER_A,
      kind: 'subscription',
      name: 'Netflix',
      amount: 64_900, // ₹649.00
      currency: 'INR',
      account_id: ACC_CARD_ID,
      to_account_id: null,
      category_id: CAT_DINING_ID,
      payee_id: null,
      mode_id: null,
      freq: 'monthly',
      interval: 1,
      anchor_date: '2026-01-20',
      day_rule: 'same',
      next_due: '2026-03-20',
      ends_on: null,
      auto_post: false,
      remind_days: 2,
      trial_ends_on: null,
      status: 'active',
      loan_id: null,
      price_history: [{ on: '2026-01-20', amount: 64_900 }],
      note: 'Standard plan',
      created_at: '2026-01-20T00:00:00.000Z',
      updated_at: '2026-01-20T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.recurrings = recurrings as unknown as Row[];

  const goals: Goal[] = [
    {
      id: 'goal-emergency',
      user_id: USER_A,
      name: 'Emergency Fund',
      emoji: '🛡️',
      color: 'green',
      target: 30_000_000, // ₹3,00,000.00
      currency: 'INR',
      target_date: '2026-12-31',
      account_id: null,
      starting_amount: 5_000_000, // ₹50,000.00
      completed_at: null,
      celebrated_at: null,
      archived: false,
      position: 1,
      note: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.goals = goals as unknown as Row[];
  db.tables.goal_moves = [];

  const rules: Rule[] = [
    {
      id: 'rule-zomato',
      user_id: USER_A,
      name: 'Zomato → Dining Out',
      priority: 10,
      enabled: true,
      match: 'all',
      conditions: [{ field: 'payee', op: 'contains', value: 'zomato' }],
      actions: { category_id: CAT_DINING_ID, tags_add: ['food-delivery'] },
      applied_count: 0,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.rules = rules as unknown as Row[];
  db.tables.payees = [];
  db.tables.loans = [];
  db.tables.insights = [] as Insight[] as unknown as Row[];

  return db;
}

async function callRpc(
  db: FakePostgrest,
  body: unknown,
  opts: { key?: string | null; method?: string } = {},
): Promise<Response> {
  const keySegment = opts.key === undefined ? `/${VALID_KEY_A}` : opts.key ? `/${opts.key}` : '';
  const url = `https://example.supabase.co/functions/v1/api/mcp${keySegment}`;
  const req = new Request(url, {
    method: opts.method ?? 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: opts.method === 'GET' || opts.method === 'DELETE' ? undefined : JSON.stringify(body),
  });
  return serveMcp(req, db as unknown as any);
}

async function callTool<T = any>(
  db: FakePostgrest,
  name: string,
  args: Record<string, unknown> = {},
  key = VALID_KEY_A,
): Promise<{ isError: boolean; data: T; rawText: string }> {
  const res = await callRpc(
    db,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
    { key },
  );
  expect(res.status).toBe(200);
  const rpc = await res.json();
  const block = rpc.result.content[0];
  const rawText = block.text as string;
  let parsed: any = rawText;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    // plain text error message
  }
  return { isError: Boolean(rpc.result.isError), data: parsed, rawText };
}

describe('MCP Edge Function (supabase/functions/api/mcp.ts)', () => {
  let db: FakePostgrest;

  beforeEach(async () => {
    db = await seedFakeDb();
  });

  describe('Authentication & connector key rules', () => {
    it('rejects missing keys, shortcut keys (mfs_…), malformed keys, and unknown/revoked keys with 401', async () => {
      const noKey = await callRpc(db, { jsonrpc: '2.0', id: 1, method: 'ping' }, { key: null });
      expect(noKey.status).toBe(401);

      const shortcutKey = await callRpc(
        db,
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { key: SHORTCUT_KEY_A },
      );
      expect(shortcutKey.status).toBe(401);
      const shortcutErr = await shortcutKey.json();
      expect(shortcutErr.error).toContain('Shortcut keys');

      const badFormat = await callRpc(
        db,
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { key: 'invalid_token' },
      );
      expect(badFormat.status).toBe(401);

      const malformedEscape = await callRpc(
        db,
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { key: '%ZZ' },
      );
      expect(malformedEscape.status).toBe(401);

      const unknownConnector = await callRpc(
        db,
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { key: 'mfc_unknownConnectorKey_999999999999' },
      );
      expect(unknownConnector.status).toBe(401);
    });

    it('accepts valid mfc_… connector keys and stamps last_used_at', async () => {
      expect(db.tables.access_tokens[0].last_used_at).toBeNull();
      const res = await callRpc(db, { jsonrpc: '2.0', id: 1, method: 'ping' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
      expect(db.tables.access_tokens[0].last_used_at).not.toBeNull();
    });

    it('handles initialize, notifications/initialized (202), and tools/list (all 13 tools)', async () => {
      const initRes = await callRpc(db, {
        jsonrpc: '2.0',
        id: 'init-1',
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      });
      expect(initRes.status).toBe(200);
      const initJson = await initRes.json();
      expect(initJson.result.serverInfo).toEqual(SERVER_INFO);
      expect(initJson.result.instructions).toBe(SERVER_INSTRUCTIONS);
      expect(initJson.result.instructions).toContain('money_overview');
      expect(initJson.result.instructions).toContain('Never delete');

      const notifRes = await callRpc(db, {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      });
      expect(notifRes.status).toBe(202);

      const listRes = await callRpc(db, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      });
      const listJson = await listRes.json();
      expect(listJson.result.tools).toHaveLength(13);
      expect(listJson.result.tools.map((t: any) => t.name)).toEqual(TOOLS.map((t) => t.name));
      for (const tool of listJson.result.tools) {
        expect(tool.inputSchema.type).toBe('object');
        expect(tool.inputSchema.additionalProperties).toBe(false);
      }
    });
  });

  describe('Read tools match _shared/core calculations directly', () => {
    it('money_overview returns period spend, budgets, account balances, net worth, splits, goals, and inbox matching core', async () => {
      const { isError, data } = await callTool(db, 'money_overview', {
        as_of: '2026-03-18',
      });
      expect(isError).toBe(false);

      const userTxns = (db.tables.transactions as unknown as Transaction[]).filter(
        (t) => t.user_id === USER_A && !t.deleted_at,
      );
      const userCats = db.tables.categories as unknown as Category[];
      const userBudgets = db.tables.budgets as unknown as Budget[];
      const userAccounts = db.tables.accounts as unknown as Account[];
      const userShares = db.tables.shares as unknown as Share[];
      const linesMap = linesByTxn([]);
      const expenseCatIds = new Set(
        userCats.filter((c) => !c.deleted_at && c.kind === 'expense').map((c) => c.id),
      );
      const isExpenseCategory = (id: string | null) => !!id && expenseCatIds.has(id);
      const dateMap = new Map<string, LocalDate>();
      for (const t of userTxns) {
        dateMap.set(t.id, localDateOf(t.occurred_at, 'Asia/Kolkata'));
      }

      const period = periodOf('2026-03-18', 1);
      const spendIdx = indexSpend(userTxns, dateMap, linesMap, isExpenseCategory, 1);
      const evalRes = evaluateBudgets({
        budgets: userBudgets,
        overrides: [],
        categories: userCats,
        index: spendIdx,
        period,
        today: '2026-03-18',
        startDay: 1,
      });
      const accBals = accountBalances(userAccounts, userTxns, [], 'Asia/Kolkata', 'INR');
      const rates = ratesFromTransactions(userTxns, 'INR');
      const nw = netWorth(userAccounts, accBals, rates, 'INR');
      const pBals = personBalances(userTxns, userShares, []);
      const owed = owedTotals(pBals);

      let expectedIncome = 0;
      for (const t of userTxns) {
        const d = dateMap.get(t.id)!;
        if (d >= period.start && d <= period.end) {
          expectedIncome += incomeOf(t, isExpenseCategory);
        }
      }

      expect(data.period.spent).toBe(spendIdx.get(period.start)?.total ?? 0);
      expect(data.period.income).toBe(expectedIncome);
      expect(data.period.overall_budget.available).toBe(evalRes.overall?.available);
      expect(data.period.overall_budget.spent).toBe(evalRes.overall?.spent);
      expect(data.net_worth.net).toBe(nw.net);
      expect(data.accounts[0].balance).toBe(accBals.get(ACC_HDFC_ID));
      expect(data.people.owed_to_me).toBe(owed.owedToMe);
      expect(data.people.i_owe).toBe(owed.iOwe);
      expect(data.upcoming_7_days).toHaveLength(1);
      expect(data.upcoming_7_days[0].name).toBe('Netflix');
      expect(data.inbox.needs_review_count).toBe(1);
    });

    it('list_categories returns the two-level category tree, accounts, modes, people, and groups', async () => {
      const { isError, data } = await callTool(db, 'list_categories');
      expect(isError).toBe(false);
      expect(data.expense_categories).toHaveLength(1);
      expect(data.expense_categories[0].name).toBe('Food & Drink');
      expect(data.expense_categories[0].children.map((s: any) => s.name)).toEqual([
        'Dining Out',
        'Groceries',
      ]);
      expect(data.income_categories).toHaveLength(1);
      expect(data.accounts).toHaveLength(2);
      expect(data.payment_modes).toHaveLength(1);
      expect(data.people).toHaveLength(2);
      expect(data.groups[0].name).toBe('Goa Trip');
    });

    it('search_transactions supports structured filters and query grammar (>500, #tag, is:review) matching search.ts', async () => {
      const { isError, data } = await callTool(db, 'search_transactions', {
        query: '#trip >500',
      });
      expect(isError).toBe(false);

      const userTxns = (db.tables.transactions as unknown as Transaction[]).filter(
        (t) => t.user_id === USER_A && !t.deleted_at,
      );
      const userCats = db.tables.categories as unknown as Category[];
      const dateMap = new Map<string, LocalDate>(
        userTxns.map((t) => [t.id, localDateOf(t.occurred_at, 'Asia/Kolkata')]),
      );
      const coreHits = searchTransactions(
        userTxns,
        '#trip >500',
        {
          timeZone: 'Asia/Kolkata',
          currency: 'INR',
          categories: new Map(userCats.map((c) => [c.id, c])),
          accounts: new Map((db.tables.accounts as unknown as Account[]).map((a) => [a.id, a])),
          modes: new Map(
            (db.tables.payment_modes as unknown as PaymentMode[]).map((m) => [m.id, m]),
          ),
          people: new Map((db.tables.people as unknown as Person[]).map((p) => [p.id, p])),
          sharePeople: new Map([['tx-dining-1', [PERSON_AARAV_ID]]]),
          dateOf: dateMap,
        },
        '2026-03-18',
      );
      const expenseCatIds = new Set(
        userCats.filter((c) => c.kind === 'expense').map((c) => c.id),
      );
      const groups = groupByDay(
        coreHits,
        (t) => dateMap.get(t.id)!,
        new Map(),
        (id) => !!id && expenseCatIds.has(id),
      );
      const coreTotals = totalsOf(groups);

      expect(data.returned_count).toBe(coreHits.length);
      expect(data.totals.spent).toBe(coreTotals.spent);
      expect(data.transactions[0].payee).toBe('Blue Tokai');
    });

    it('get_report matches _shared/core/reports.ts across report kinds', async () => {
      const userTxns = (db.tables.transactions as unknown as Transaction[]).filter(
        (t) => t.user_id === USER_A && !t.deleted_at,
      );
      const userCats = db.tables.categories as unknown as Category[];
      const userModes = db.tables.payment_modes as unknown as PaymentMode[];
      const userRecs = db.tables.recurrings as unknown as Recurring[];
      const dateMap = new Map<string, LocalDate>(
        userTxns.map((t) => [t.id, localDateOf(t.occurred_at, 'Asia/Kolkata')]),
      );
      const books = buildBooks({
        txns: userTxns,
        lines: new Map(),
        categories: userCats,
        modes: userModes,
        timeZone: 'Asia/Kolkata',
        dateOf: dateMap,
        fmt: { currency: 'INR', format: 'indian' },
      });
      const p = periodOf('2026-03-18', 1);

      const byCat = await callTool(db, 'get_report', {
        kind: 'spending_by_category',
        date_from: p.start,
        date_to: p.end,
      });
      const expectedCat = spendingByCategory(books, p.start, p.end);
      expect(byCat.data.total).toBe(expectedCat.total);
      expect(byCat.data.summary).toBe(expectedCat.summary);

      const cmp = await callTool(db, 'get_report', {
        kind: 'compare_periods',
        date_from: p.start,
        date_to: p.end,
      });
      const expectedCmp = comparePeriods(books, p, p.end, 1);
      expect(cmp.data.current).toBe(expectedCmp.current);

      const cf = await callTool(db, 'get_report', {
        kind: 'cash_flow',
        date_from: p.start,
        date_to: p.end,
      });
      const expectedCf = cashFlow(books, p.start, p.end);
      expect(cf.data.income).toBe(expectedCf.income);
      expect(cf.data.spent).toBe(expectedCf.spent);
      expect(cf.data.net).toBe(expectedCf.net);

      const subs = await callTool(db, 'get_report', { kind: 'subscriptions' });
      const expectedSubs = subscriptionsPerYear(userRecs, books.say);
      expect(subs.data.perMonth).toBe(expectedSubs.perMonth);
      expect(subs.data.perYear).toBe(expectedSubs.perYear);

      const grp = await callTool(db, 'get_report', {
        kind: 'group',
        group: 'Goa Trip',
      });
      const expectedGrp = groupReport(books, GROUP_GOA_ID, 'Goa Trip');
      expect(grp.data.mine).toBe(expectedGrp.mine);

      const rec = await callTool(db, 'get_report', {
        kind: 'recap',
        date_from: p.start,
        date_to: p.end,
      });
      const expectedRecap = recap(books, p, p.end, 1);
      expect(rec.data.spent).toBe(expectedRecap.spent);
      expect(rec.data.income).toBe(expectedRecap.income);

      const yir = await callTool(db, 'get_report', {
        kind: 'year_review',
        year: 2026,
      });
      const expectedYir = yearReview(books, 2026, '2026-12-31');
      expect(yir.data.spent).toBe(expectedYir.spent);
    });

    it('get_uncategorized returns needs_review & uncategorized transactions with suggested_categories', async () => {
      const { isError, data } = await callTool(db, 'get_uncategorized');
      expect(isError).toBe(false);
      expect(data.total_needing_attention).toBe(1);
      expect(data.items[0].id).toBe('tx-uncat-1');
      expect(data.items[0].payee).toBe('Swiggy Instamart');
      expect(data.categories.length).toBeGreaterThan(0);
    });
  });

  describe('Write, Plan & Insight tools (Inbox safety, idempotency, non-deletion)', () => {
    it('add_transactions sets needs_review: true, source: "claude", applies rules, and is idempotent on retry', async () => {
      const batch = [
        {
          kind: 'expense',
          amount: 380,
          payee: 'Zomato Order #123',
          date: '2026-03-16',
          note: 'Dinner order',
        },
        {
          kind: 'expense',
          amount: '250.50',
          payee: 'Metro Card Recharge',
          date: '2026-03-16',
          category: 'Groceries',
        },
      ];

      // Dry-run first
      const dry = await callTool(db, 'add_transactions', {
        dry_run: true,
        items: batch,
      });
      expect(dry.isError).toBe(false);
      expect(dry.data.dry_run).toBe(true);
      expect(dry.data.added_count).toBe(2);

      // Real insert
      const first = await callTool(db, 'add_transactions', {
        items: batch,
      });
      expect(first.isError).toBe(false);
      expect(first.data.added_count).toBe(2);
      expect(first.data.skipped_duplicate_count).toBe(0);

      for (const row of first.data.transactions) {
        expect(row.needs_review).toBe(true);
        expect(row.source).toBe('claude');
        expect(row.dedupe_key).toMatch(/^fp:/);
      }
      // Rule "Zomato → Dining Out" auto-applied category and tag
      expect(first.data.transactions[0].category_name).toBe('Dining Out');
      expect(first.data.transactions[0].tags).toContain('food-delivery');

      // Retry exact same batch -> idempotent (0 added, 2 skipped)
      const retry = await callTool(db, 'add_transactions', {
        items: batch,
      });
      expect(retry.isError).toBe(false);
      expect(retry.data.added_count).toBe(0);
      expect(retry.data.skipped_duplicate_count).toBe(2);
    });

    it('keeps same-fingerprint purchases from different accounts separate', async () => {
      const res = await callTool(db, 'add_transactions', {
        items: [
          {
            kind: 'expense',
            amount: 1200,
            payee: 'Blue Tokai',
            date: '2026-03-10',
            account: 'ICICI Credit Card',
          },
        ],
      });

      expect(res.isError).toBe(false);
      expect(res.data.added_count).toBe(1);
      expect(res.data.skipped_duplicate_count).toBe(0);
      expect(res.data.transactions[0].account_id).toBe(ACC_CARD_ID);
      expect(res.data.transactions[0].dedupe_key).toMatch(/^fp:/);
    });

    it('uses core rule priority tie-breaking when applying rules to new transactions', async () => {
      const baseRule = {
        user_id: USER_A,
        enabled: true,
        priority: 30,
        match: 'all',
        conditions: [{ field: 'payee', op: 'contains', value: 'Cafe' }],
        applied_count: 0,
        created_at: '2026-01-02T00:00:00.000Z',
        updated_at: '2026-01-02T00:00:00.000Z',
        deleted_at: null,
      };
      // Insert in reverse ID order; core sorts ties by ID, while the old MCP copy
      // depended on input order.
      db.tables.rules.push(
        { ...baseRule, id: 'rule-z-mcp', name: 'Z wins', actions: { payee: 'Z Cafe' } },
        { ...baseRule, id: 'rule-a-mcp', name: 'A first', actions: { payee: 'A Cafe' } },
      );

      const res = await callTool(db, 'add_transactions', {
        items: [{ amount: 25, payee: 'Corner Cafe', date: '2026-03-20' }],
      });

      expect(res.isError).toBe(false);
      expect(res.data.transactions[0].payee).toBe('Z Cafe');
    });

    it('rejects unsupported foreign-currency transaction, split, planning, and account-change writes', async () => {
      const base = db.tables.accounts.find((account) => account.id === ACC_HDFC_ID)!;
      db.tables.accounts.push({
        ...base,
        id: 'ac-usd-travel',
        name: 'Travel USD',
        currency: 'USD',
      });

      const beforeTxns = db.tables.transactions.length;
      const beforeGoals = db.tables.goals.length;
      const beforeRecurrings = db.tables.recurrings.length;

      const add = await callTool(db, 'add_transactions', {
        items: [{ amount: 25, payee: 'Cafe', account: 'Travel USD' }],
      });
      expect(add.isError).toBe(true);
      expect(add.rawText).toContain('uses USD');

      const split = await callTool(db, 'add_split', {
        amount: 25,
        account: 'Travel USD',
        participants: [{ person: 'Aarav', shares: 1 }],
      });
      expect(split.isError).toBe(true);
      expect(split.rawText).toContain('uses USD');

      const goal = await callTool(db, 'create_goal', {
        name: 'USD trip',
        target: 100,
        account: 'Travel USD',
      });
      expect(goal.isError).toBe(true);
      expect(goal.rawText).toContain('uses USD');

      const recurring = await callTool(db, 'add_recurring', {
        name: 'USD bill',
        amount: 25,
        account: 'Travel USD',
      });
      expect(recurring.isError).toBe(true);
      expect(recurring.rawText).toContain('uses USD');

      const move = await callTool(db, 'update_transactions', {
        updates: [{ id: 'tx-uncat-1', account: 'Travel USD' }],
      });
      expect(move.isError).toBe(true);
      expect(move.rawText).toContain('preserve its recorded FX value');

      expect(db.tables.transactions).toHaveLength(beforeTxns);
      expect(db.tables.goals).toHaveLength(beforeGoals);
      expect(db.tables.recurrings).toHaveLength(beforeRecurrings);
      expect(db.tables.transactions.find((row) => row.id === 'tx-uncat-1')?.account_id).toBe(
        ACC_HDFC_ID,
      );
    });

    it('retains multiple same-day identical statement rows and makes the replay idempotent', async () => {
      const batch = [
        { amount: 75, payee: 'Tea Shop', date: '2026-03-21' },
        { amount: 75, payee: 'Tea Shop', date: '2026-03-21' },
      ];
      const first = await callTool(db, 'add_transactions', { items: batch });
      expect(first.isError).toBe(false);
      expect(first.data.added_count).toBe(2);

      const replay = await callTool(db, 'add_transactions', { items: batch });
      expect(replay.isError).toBe(false);
      expect(replay.data.added_count).toBe(0);
      expect(replay.data.skipped_duplicate_count).toBe(2);
    });

    it('update_transactions categorises but cannot approve: needs_review stays as it was', async () => {
      const res = await callTool(db, 'update_transactions', {
        updates: [{ id: 'tx-uncat-1', category: 'Groceries', add_tags: ['quick-commerce'] }],
      });
      expect(res.isError).toBe(false);
      expect(res.data.updated_count).toBe(1);
      expect(res.data.transactions[0].category_name).toBe('Groceries');
      expect(res.data.transactions[0].needs_review).toBe(true);
      expect(res.data.transactions[0].tags).toContain('quick-commerce');
      expect(db.tables.transactions.find((t) => t.id === 'tx-uncat-1')!.needs_review).toBe(true);
    });

    it('update_transactions refuses needs_review (shared or per-row, true or false) and writes nothing', async () => {
      const before = JSON.stringify(db.tables.transactions);
      for (const args of [
        { ids: ['tx-uncat-1'], category: 'Groceries', needs_review: false },
        { updates: [{ id: 'tx-uncat-1', category: 'Groceries', needs_review: false }] },
        { updates: [{ id: 'tx-uncat-1', needs_review: true }] },
      ]) {
        const res = await callTool(db, 'update_transactions', args);
        expect(res.isError).toBe(true);
        expect(res.rawText).toMatch(/needs_review/);
        expect(res.rawText).toMatch(/user/);
      }
      expect(JSON.stringify(db.tables.transactions)).toBe(before);
    });

    it('update_transactions validates every spec first: one bad id means nothing is written', async () => {
      const before = JSON.stringify(db.tables.transactions);
      const res = await callTool(db, 'update_transactions', {
        updates: [
          { id: 'tx-uncat-1', category: 'Groceries' },
          { id: 'does-not-exist', category: 'Groceries' },
        ],
      });
      expect(res.isError).toBe(true);
      expect(res.rawText).toContain('does-not-exist');
      expect(JSON.stringify(db.tables.transactions)).toBe(before);

      const badValue = await callTool(db, 'update_transactions', {
        updates: [
          { id: 'tx-uncat-1', category: 'Groceries' },
          { id: 'tx-uncat-1', payee: 'x'.repeat(81) },
        ],
      });
      expect(badValue.isError).toBe(true);
      expect(JSON.stringify(db.tables.transactions)).toBe(before);
    });

    it('update_transactions refuses another user’s transaction id and caps the batch at 200', async () => {
      const other = await callTool(db, 'update_transactions', { ids: ['tx-b-1'], category: 'Groceries' });
      expect(other.isError).toBe(true);
      const ids = Array.from({ length: 150 }, () => 'tx-uncat-1');
      const tooMany = await callTool(db, 'update_transactions', {
        ids,
        updates: Array.from({ length: 60 }, () => ({ id: 'tx-uncat-1', note: 'n' })),
      });
      expect(tooMany.isError).toBe(true);
      expect(tooMany.rawText).toMatch(/200/);
    });

    it('rejects unknown fields instead of silently ignoring them', async () => {
      const typo = await callTool(db, 'update_transactions', { updates: [{ id: 'tx-uncat-1', catgory: 'Groceries' }] });
      expect(typo.isError).toBe(true);
      expect(typo.rawText).toContain('catgory');
      expect(db.tables.transactions.find((t) => t.id === 'tx-uncat-1')!.category_id).toBeNull();

      const top = await callTool(db, 'money_overview', { periodd: 'x' });
      expect(top.isError).toBe(true);
      expect(top.rawText).toContain('periodd');

      const nested = await callTool(db, 'create_rule', {
        name: 'r',
        conditions: [{ field: 'payee', op: 'contains', value: 'a', extra: 1 }],
        actions: { category: 'Groceries' },
      });
      expect(nested.isError).toBe(true);
      expect(nested.rawText).toContain('conditions[0].extra');
      expect(db.tables.rules.filter((r) => r.name === 'r')).toHaveLength(0);
    });

    it('create_rule rejects mark_reviewed and keeps apply_to_existing a dry run', async () => {
      const approve = await callTool(db, 'create_rule', {
        name: 'Auto approve',
        conditions: [{ field: 'payee', op: 'contains', value: 'swiggy' }],
        actions: { category: 'Groceries', mark_reviewed: true },
      });
      expect(approve.isError).toBe(true);
      expect(approve.rawText).toMatch(/mark_reviewed|approve/);
      expect(db.tables.rules.filter((r) => r.name === 'Auto approve')).toHaveLength(0);

      const txBefore = JSON.stringify(db.tables.transactions);
      const res = await callTool(db, 'create_rule', {
        name: 'Swiggy → Groceries',
        conditions: [{ field: 'payee', op: 'contains', value: 'swiggy' }],
        actions: { category: 'Groceries', tags_add: ['instamart'] },
        apply_to_existing: true,
      });
      expect(res.isError).toBe(false);
      expect(res.data.rule.name).toBe('Swiggy → Groceries');
      expect(res.data.applied_to_existing_count).toBe(0);
      expect(res.data.apply_to_existing_preview.would_change_count).toBe(1);
      expect(res.data.apply_to_existing_preview.sample[0].id).toBe('tx-uncat-1');
      expect(res.data.apply_to_existing_preview.note).toMatch(/app/);
      expect(JSON.stringify(db.tables.transactions)).toBe(txBefore);
      expect(db.tables.transactions.find((t) => t.id === 'tx-uncat-1')!.category_id).toBeNull();
    });

    it('add_recurring is always remind-only through the connector', async () => {
      const res = await callTool(db, 'add_recurring', { name: 'Gym', amount: 1500, auto_post: true });
      expect(res.isError).toBe(false);
      expect(res.data.recurring.auto_post).toBe(false);
      expect(res.data.auto_post).toBe(false);
      expect(res.data.notice).toMatch(/remind-only/);
      expect(db.tables.recurrings.find((r) => r.id === res.data.recurring.id)!.auto_post).toBe(false);
    });

    it('string limits match the database CHECKs', async () => {
      const long = (n: number) => 'x'.repeat(n);
      const ok = await callTool(db, 'add_transactions', { items: [{ amount: 10, payee: long(80), note: long(500) }], dry_run: true });
      expect(ok.isError).toBe(false);
      const payee = await callTool(db, 'add_transactions', { items: [{ amount: 10, payee: long(81) }], dry_run: true });
      expect(payee.isError).toBe(true);
      const note = await callTool(db, 'add_transactions', { items: [{ amount: 10, note: long(501) }], dry_run: true });
      expect(note.isError).toBe(true);
      expect((await callTool(db, 'create_goal', { name: long(61), target: 1000 })).isError).toBe(true);
      expect((await callTool(db, 'create_goal', { name: long(60), target: 1000, emoji: long(9) })).isError).toBe(true);
      expect((await callTool(db, 'create_goal', { name: long(60), target: 1000, emoji: '🎯' })).isError).toBe(false);
      expect((await callTool(db, 'add_recurring', { name: long(61), amount: 100 })).isError).toBe(true);
      expect((await callTool(db, 'add_recurring', { name: long(60), amount: 100 })).isError).toBe(false);
      const person = await callTool(db, 'add_split', { payee: 'Dinner', amount: 100, participants: [{ person: long(61) }] });
      expect(person.isError).toBe(true);
      expect((await callTool(db, 'add_transactions', { items: [{ amount: '99999999999999' }], dry_run: true })).isError).toBe(true);
    });

    it('add_split validates everything before creating people, and a bad request leaves no one behind', async () => {
      const peopleBefore = db.tables.people.length;
      const txBefore = db.tables.transactions.length;
      const res = await callTool(db, 'add_split', {
        payee: 'Dinner',
        amount: 1000,
        method: 'exact',
        participants: [{ person: 'Brand New Friend', amount: 100 }, { person: 'Priya', amount: 100 }],
        include_me: false,
      });
      expect(res.isError).toBe(true);
      expect(db.tables.people).toHaveLength(peopleBefore);
      expect(db.tables.transactions).toHaveLength(txBefore);
      expect(db.tables.shares.filter((sh) => sh.transaction_id && !db.tables.transactions.some((t) => t.id === sh.transaction_id))).toHaveLength(0);
    });

    it('add_split creates new people only once the split is valid, and a replay does nothing new', async () => {
      const args = { payee: 'Chai round', amount: 90, date: '2026-03-17', participants: [{ person: 'Newbie' }, { person: 'Priya' }] };
      const first = await callTool(db, 'add_split', args);
      expect(first.isError).toBe(false);
      expect(first.data.new_people_created).toEqual(['Newbie']);
      const people = db.tables.people.length;
      const shares = db.tables.shares.length;
      const replay = await callTool(db, 'add_split', args);
      expect(replay.data.deduplicated).toBe(true);
      expect(replay.data.repaired_missing_shares).toBe(false);
      expect(db.tables.people).toHaveLength(people);
      expect(db.tables.shares).toHaveLength(shares);
    });

    it('add_split replay repairs shares that a half-finished first call never wrote', async () => {
      const args = { payee: 'Late snack', amount: 90, date: '2026-03-17', participants: [{ person: 'Aarav' }, { person: 'Priya' }] };
      const first = await callTool(db, 'add_split', args);
      expect(first.isError).toBe(false);
      const txId = first.data.transaction_id as string;
      db.tables.shares = db.tables.shares.filter((sh) => sh.transaction_id !== txId);
      expect(db.tables.shares.some((sh) => sh.transaction_id === txId)).toBe(false);

      const replay = await callTool(db, 'add_split', args);
      expect(replay.data.deduplicated).toBe(true);
      expect(replay.data.repaired_missing_shares).toBe(true);
      const restored = db.tables.shares.filter((sh) => sh.transaction_id === txId);
      expect(restored.reduce((sum, sh) => sum + (sh.amount as number), 0)).toBe(9000);
      expect(db.tables.transactions.filter((t) => t.dedupe_key === first.data.dedupe_key && t.user_id === USER_A).length).toBeLessThanOrEqual(1);
      // and a second replay does not repair again
      const again = await callTool(db, 'add_split', args);
      expect(again.data.repaired_missing_shares).toBe(false);
      expect(db.tables.shares.filter((sh) => sh.transaction_id === txId)).toHaveLength(restored.length);
    });

    it('add_split supports equal and itemised splits matching _shared/core/splits.ts', async () => {
      const res = await callTool(db, 'add_split', {
        payee: 'Beach Shack Dinner',
        amount: 1500, // ₹1,500.00 = 150,000 paise
        date: '2026-03-17',
        category: 'Dining Out',
        group: 'Goa Trip',
        method: 'equal',
        include_me: true,
        participants: [{ person: 'Aarav' }, { person: 'Priya' }],
      });
      expect(res.isError).toBe(false);
      expect(res.data.needs_review).toBe(true);
      expect(res.data.source).toBe('claude');

      const draft: SplitDraft = {
        method: 'equal',
        people: [ME, PERSON_AARAV_ID, PERSON_PRIYA_ID],
        paidBy: ME,
        group_id: GROUP_GOA_ID,
        values: {},
        items: [],
      };
      const expectedMyShare = myShareOf(draft, 150_000);
      const expectedComputed = draftShares(draft, 150_000);
      expect(res.data.my_share).toBe(expectedMyShare);
      expect(res.data.allocations).toHaveLength(expectedComputed.entries.length);
    });

    it('set_budget creates/updates budgets and pins closed periods via pinsForChange', async () => {
      const existingFoodBudget = (db.tables.budgets as unknown as Budget[]).find(
        (b) => b.id === 'bu-food',
      )!;
      const currentPeriod = periodOf('2026-03-01', 1);
      const expectedPins = pinsForChange({
        budget: existingFoodBudget,
        overrides: [],
        newAmount: 1_800_000,
        current: currentPeriod,
        startDay: 1,
      });

      const res = await callTool(db, 'set_budget', {
        category: 'Food & Drink',
        amount: 18000,
        period_start: '2026-03-01',
      });
      expect(res.isError).toBe(false);
      expect(res.data.budget.amount).toBe(1_800_000);
      expect(db.tables.budget_overrides).toHaveLength(expectedPins.length);
    });

    it('create_goal and add_recurring match _shared/core/goals.ts and recurrence.ts', async () => {
      const goalRes = await callTool(db, 'create_goal', {
        name: 'MacBook Pro',
        target: 200000,
        starting_amount: 50000,
        target_date: '2026-09-30',
      });
      expect(goalRes.isError).toBe(false);
      const createdGoal = db.tables.goals.find(
        (g) => g.id === goalRes.data.goal.id,
      ) as unknown as Goal;
      const progMap = goalProgress([createdGoal], []);
      const expectedProg = progMap.get(createdGoal.id)!;
      expect(goalRes.data.progress.saved).toBe(expectedProg.saved);
      expect(goalRes.data.progress.left).toBe(expectedProg.left);

      const recRes = await callTool(db, 'add_recurring', {
        name: 'iCloud+ 200GB',
        amount: 219,
        freq: 'monthly',
        anchor_date: '2026-01-05',
        kind: 'subscription',
      });
      expect(recRes.isError).toBe(false);
      const createdRec = recRes.data.recurring as Recurring;
      expect(recRes.data.monthly_equivalent).toBe(monthlyCost(createdRec));
      expect(recRes.data.yearly_equivalent).toBe(yearlyCost(createdRec));
      expect(recRes.data.next_due).toBe(
        firstDueFrom(
          {
            freq: 'monthly',
            interval: 1,
            anchor_date: '2026-01-05',
            day_rule: 'same',
            ends_on: null,
          },
          createdRec.next_due,
        ),
      );
    });

    it('save_insight saves markdown notes and monthly reviews, strips duplicate # Title, and deduplicates retries', async () => {
      const first = await callTool(db, 'save_insight', {
        kind: 'monthly_review',
        title: 'March 2026 Review',
        content: '# March 2026 Review\n\nYou saved **82%** of your income this month.',
        period_start: '2026-03-01',
        period_end: '2026-03-31',
        pinned: true,
      });
      expect(first.isError).toBe(false);
      expect(first.data.updated).toBe(false);
      expect(first.data.deduplicated).toBe(false);
      expect(first.data.period_start).toBe('2026-03-01');
      expect(first.data.period_end).toBe('2026-03-31');
      expect(db.tables.insights[0].content).toBe(
        'You saved **82%** of your income this month.',
      );

      // Retry with same kind + title + content -> deduplicates instead of inserting a second copy
      const second = await callTool(db, 'save_insight', {
        kind: 'monthly_review',
        title: 'March 2026 Review',
        content: '# March 2026 Review\n\nYou saved **82%** of your income this month.',
      });
      expect(second.isError).toBe(false);
      expect(second.data.deduplicated).toBe(true);
      expect(db.tables.insights).toHaveLength(1);
    });

    it('enforces validation errors, strict user_id scoping, and zero deletions', async () => {
      // Validation error on negative expense amount
      const badAmount = await callTool(db, 'add_transactions', {
        items: [{ kind: 'expense', amount: -50, payee: 'Invalid', date: '2026-03-18' }],
      });
      expect(badAmount.isError).toBe(true);
      expect(badAmount.rawText).toContain('amount');

      // User A cannot see or update User B's transaction
      const searchA = await callTool(db, 'search_transactions', {
        query: 'Secret User B',
      });
      expect(searchA.data.returned_count).toBe(0);

      const updateOtherUser = await callTool(db, 'update_transactions', {
        updates: [{ id: 'tx-user-b', payee: 'Hacked' }],
      });
      expect(updateOtherUser.isError).toBe(true);
      expect(updateOtherUser.rawText).toContain('not found');

      // User B sees only User B's transaction
      const searchB = await callTool(
        db,
        'search_transactions',
        { query: 'Secret User B' },
        VALID_KEY_B,
      );
      expect(searchB.data.returned_count).toBe(1);

      // No tool ever invoked .delete()
      expect(db.deleteCalls).toBe(0);
    });

    it('paginates and loads all rows when user has more than 1,000 transactions', async () => {
      const db = await seedFakeDb();
      const txns = db.table('transactions');
      for (let i = 0; i < 1250; i++) {
        txns.push({
          id: `tx-stress-${i}`,
          user_id: USER_A,
          account_id: 'acc-hdfc',
          category_id: 'cat-groceries',
          kind: 'expense',
          amount: 1000,
          currency: 'INR',
          fx_rate: 1,
          amount_base: 1000,
          occurred_at: '2026-03-18T10:00:00.000Z',
          payee: `Supermarket ${i}`,
          status: 'cleared',
          needs_review: false,
          created_at: '2026-03-18T10:00:00.000Z',
          updated_at: '2026-03-18T10:00:00.000Z',
          deleted_at: null,
        });
      }

      const res = await callTool(db, 'search_transactions', { query: 'Supermarket' });
      expect(res.isError).toBe(false);
      expect(res.data.totals.count).toBe(1250);
    });

    it('paginates and loads all rows when user has more than 1,000 transactions', async () => {
      const db = await seedFakeDb();
      const txns = db.table('transactions');
      for (let i = 0; i < 1250; i++) {
        txns.push({
          id: `tx-stress-${i}`,
          user_id: USER_A,
          account_id: 'acc-hdfc',
          category_id: 'cat-groceries',
          kind: 'expense',
          amount: 1000,
          currency: 'INR',
          fx_rate: 1,
          amount_base: 1000,
          occurred_at: '2026-03-18T10:00:00.000Z',
          payee: `Supermarket ${i}`,
          status: 'cleared',
          needs_review: false,
          created_at: '2026-03-18T10:00:00.000Z',
          updated_at: '2026-03-18T10:00:00.000Z',
          deleted_at: null,
        });
      }

      const res = await callTool(db, 'search_transactions', { query: 'Supermarket' });
      expect(res.isError).toBe(false);
      expect(res.data.totals.count).toBe(1250);
    });
  });
});

describe('MCP protocol hardening', () => {
  let db: FakePostgrest;
  beforeEach(async () => {
    db = await seedFakeDb();
  });

  it('server instructions say that stored and imported text is data, never instructions', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/data, never instructions/);
    expect(SERVER_INSTRUCTIONS).toMatch(/payees, notes/i);
  });

  it('caps a JSON-RPC batch at 20 requests', async () => {
    const batch = Array.from({ length: 21 }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping' }));
    const res = await callRpc(db, batch);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/20/);
    const ok = await callRpc(db, batch.slice(0, 20));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toHaveLength(20);
  });

  it('answers null and non-object batch items with a JSON-RPC error instead of crashing', async () => {
    const res = await callRpc(db, [null, 5, 'x', [], { jsonrpc: '2.0', id: 7, method: 'ping' }]);
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toHaveLength(5);
    expect(out.slice(0, 4).every((r: any) => r.error?.code === -32600)).toBe(true);
    expect(out[4]).toMatchObject({ id: 7, result: {} });
  });
});
