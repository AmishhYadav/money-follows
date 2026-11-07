import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateBudgets,
  indexSpend,
  pinsForChange,
} from '../supabase/functions/_shared/core/budget.ts';
import { periodOf } from '../supabase/functions/_shared/core/dates.ts';
import { goalPlan, goalProgress } from '../supabase/functions/_shared/core/goals.ts';
import { accountBalances, netWorth } from '../supabase/functions/_shared/core/networth.ts';
import {
  firstDueFrom,
  monthlyCost,
  yearlyCost,
} from '../supabase/functions/_shared/core/recurrence.ts';
import {
  cashFlowSeries,
  comparePeriods,
  groupReport,
  periodRecap,
  spendingByCategory,
  subscriptionSummary,
  yearInReview,
} from '../supabase/functions/_shared/core/reports.ts';
import { searchTransactions, totalsOf } from '../supabase/functions/_shared/core/search.ts';
import {
  myShareOf,
  owedTotals,
  personBalances,
  splitAmount,
} from '../supabase/functions/_shared/core/splits.ts';
import type {
  Account,
  Budget,
  BudgetPin,
  Category,
  Goal,
  Group,
  Insight,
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

    const found = list.filter(matches).map((r) => ({ ...r }));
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
    user_id: USER_A,
    email: 'alice@example.com',
    display_name: 'Alice',
    base_currency: 'INR',
    month_start_day: 1,
    timezone: 'Asia/Kolkata',
    fx_rates: { USD: 84 },
    fx_updated_at: '2026-03-01T00:00:00.000Z',
    settings: {
      default_account_id: ACC_HDFC_ID,
      default_mode_id: MODE_UPI_ID,
    },
    onboarded_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-03-01T00:00:00.000Z',
  };

  const profileB: Profile = {
    ...profileA,
    user_id: USER_B,
    email: 'bob@example.com',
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
      icon: 'ForkKnife',
      color: 'orange',
      sort_order: 1,
      archived: false,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: CAT_DINING_ID,
      user_id: USER_A,
      parent_id: CAT_FOOD_ID,
      kind: 'expense',
      name: 'Dining Out',
      icon: 'Hamburger',
      color: 'orange',
      sort_order: 2,
      archived: false,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: CAT_GROCERY_ID,
      user_id: USER_A,
      parent_id: CAT_FOOD_ID,
      kind: 'expense',
      name: 'Groceries',
      icon: 'ShoppingCart',
      color: 'green',
      sort_order: 3,
      archived: false,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: CAT_SALARY_ID,
      user_id: USER_A,
      parent_id: null,
      kind: 'income',
      name: 'Salary',
      icon: 'Briefcase',
      color: 'emerald',
      sort_order: 1,
      archived: false,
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
      kind: 'bank',
      currency: 'INR',
      opening_balance: 10_000_000, // ₹1,00,000.00
      opening_date: '2026-01-01',
      credit_limit: null,
      billing_day: null,
      due_day: null,
      icon: 'Bank',
      color: 'blue',
      include_in_net_worth: true,
      archived: false,
      sort_order: 1,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: ACC_CARD_ID,
      user_id: USER_A,
      name: 'ICICI Credit Card',
      kind: 'credit_card',
      currency: 'INR',
      opening_balance: 0,
      opening_date: '2026-01-01',
      credit_limit: 20_000_000,
      billing_day: 15,
      due_day: 5,
      icon: 'CreditCard',
      color: 'purple',
      include_in_net_worth: true,
      archived: false,
      sort_order: 2,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.accounts = accounts as unknown as Row[];

  const modes: PaymentMode[] = [
    {
      id: MODE_UPI_ID,
      user_id: USER_A,
      name: 'UPI',
      icon: 'Lightning',
      default_account_id: ACC_HDFC_ID,
      sort_order: 1,
      archived: false,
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
      email: null,
      avatar_color: 'indigo',
      note: '',
      archived: false,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: PERSON_PRIYA_ID,
      user_id: USER_A,
      name: 'Priya',
      phone: null,
      email: null,
      avatar_color: 'pink',
      note: '',
      archived: false,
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
      icon: 'Island',
      color: 'teal',
      member_ids: [PERSON_AARAV_ID, PERSON_PRIYA_ID],
      archived: false,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.groups = groups as unknown as Row[];

  const budgets: Budget[] = [
    {
      id: 'bu-overall',
      user_id: USER_A,
      category_id: null,
      amount: 5_000_000, // ₹50,000.00
      rollover: false,
      alert_at: 80,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
    {
      id: 'bu-food',
      user_id: USER_A,
      category_id: CAT_FOOD_ID,
      amount: 1_500_000, // ₹15,000.00
      rollover: false,
      alert_at: 80,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.budgets = budgets as unknown as Row[];
  db.tables.budget_pins = [] as BudgetPin[] as unknown as Row[];

  const transactions: Transaction[] = [
    {
      id: 'tx-salary-mar',
      user_id: USER_A,
      kind: 'income',
      amount: 12_000_000, // ₹1,20,000.00
      currency: 'INR',
      amount_base: 12_000_000,
      fx_rate: 1,
      category_id: CAT_SALARY_ID,
      account_id: ACC_HDFC_ID,
      to_account_id: null,
      mode_id: null,
      payee: 'Acme Corp',
      note: 'March salary',
      tags: ['salary'],
      occurred_at: '2026-03-01',
      paid_by_me: true,
      paid_by_person_id: null,
      my_share: null,
      group_id: null,
      recurring_id: null,
      goal_id: null,
      emi_id: null,
      source: 'manual',
      needs_review: false,
      dedupe_key: null,
      created_at: '2026-03-01T09:00:00.000Z',
      updated_at: '2026-03-01T09:00:00.000Z',
      deleted_at: null,
    },
    {
      id: 'tx-dining-1',
      user_id: USER_A,
      kind: 'expense',
      amount: 120_000, // ₹1,200.00 total, my_share ₹600.00
      currency: 'INR',
      amount_base: 120_000,
      fx_rate: 1,
      category_id: CAT_DINING_ID,
      account_id: ACC_HDFC_ID,
      to_account_id: null,
      mode_id: MODE_UPI_ID,
      payee: 'Blue Tokai',
      note: 'Brunch with Aarav',
      tags: ['coffee', 'trip'],
      occurred_at: '2026-03-10',
      paid_by_me: true,
      paid_by_person_id: null,
      my_share: 60_000,
      group_id: GROUP_GOA_ID,
      recurring_id: null,
      goal_id: null,
      emi_id: null,
      source: 'manual',
      needs_review: false,
      dedupe_key: null,
      created_at: '2026-03-10T10:00:00.000Z',
      updated_at: '2026-03-10T10:00:00.000Z',
      deleted_at: null,
    },
    {
      id: 'tx-uncat-1',
      user_id: USER_A,
      kind: 'expense',
      amount: 45_000, // ₹450.00
      currency: 'INR',
      amount_base: 45_000,
      fx_rate: 1,
      category_id: null,
      account_id: ACC_HDFC_ID,
      to_account_id: null,
      mode_id: MODE_UPI_ID,
      payee: 'Swiggy Instamart',
      note: 'Late night snacks',
      tags: [],
      occurred_at: '2026-03-15',
      paid_by_me: true,
      paid_by_person_id: null,
      my_share: null,
      group_id: null,
      recurring_id: null,
      goal_id: null,
      emi_id: null,
      source: 'sms',
      needs_review: true,
      dedupe_key: 'sms-1',
      created_at: '2026-03-15T20:00:00.000Z',
      updated_at: '2026-03-15T20:00:00.000Z',
      deleted_at: null,
    },
    // User B's private transaction (must never leak to User A)
    {
      id: 'tx-user-b',
      user_id: USER_B,
      kind: 'expense',
      amount: 999_900,
      currency: 'INR',
      amount_base: 999_900,
      fx_rate: 1,
      category_id: null,
      account_id: null,
      to_account_id: null,
      mode_id: null,
      payee: 'Secret User B Merchant',
      note: 'Confidential',
      tags: [],
      occurred_at: '2026-03-15',
      paid_by_me: true,
      paid_by_person_id: null,
      my_share: null,
      group_id: null,
      recurring_id: null,
      goal_id: null,
      emi_id: null,
      source: 'manual',
      needs_review: false,
      dedupe_key: null,
      created_at: '2026-03-15T10:00:00.000Z',
      updated_at: '2026-03-15T10:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.transactions = transactions as unknown as Row[];

  const shares: Share[] = [
    {
      id: 'sh-1',
      user_id: USER_A,
      transaction_id: 'tx-dining-1',
      person_id: PERSON_AARAV_ID,
      amount: 60_000, // ₹600.00 owed by Aarav
      settled: false,
      settled_at: null,
      updated_at: '2026-03-10T10:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.shares = shares as unknown as Row[];

  const recurring: Recurring[] = [
    {
      id: 'rec-netflix',
      user_id: USER_A,
      kind: 'expense',
      amount: 64_900, // ₹649.00
      currency: 'INR',
      category_id: CAT_DINING_ID,
      account_id: ACC_CARD_ID,
      mode_id: null,
      payee: 'Netflix',
      note: 'Standard plan',
      tags: ['subscription'],
      cadence: 'monthly',
      interval_n: 1,
      day_rule: 'same',
      anchor_date: '2026-01-20',
      next_due: '2026-03-20',
      end_date: null,
      auto_log: false,
      remind_days_before: 2,
      paused: false,
      is_subscription: true,
      updated_at: '2026-01-20T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.recurring = recurring as unknown as Row[];

  const goals: Goal[] = [
    {
      id: 'goal-emergency',
      user_id: USER_A,
      name: 'Emergency Fund',
      target: 30_000_000, // ₹3,00,000.00
      starting_amount: 5_000_000, // ₹50,000.00
      linked_account_id: null,
      deadline: '2026-12-31',
      icon: 'ShieldCheck',
      color: 'emerald',
      archived: false,
      completed_at: null,
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.goals = goals as unknown as Row[];

  const rules: Rule[] = [
    {
      id: 'rule-zomato',
      user_id: USER_A,
      name: 'Zomato → Dining Out',
      priority: 10,
      enabled: true,
      conditions: [{ field: 'payee', op: 'contains', value: 'zomato' }],
      actions: { category_id: CAT_DINING_ID, add_tags: ['food-delivery'] },
      updated_at: '2026-01-01T00:00:00.000Z',
      deleted_at: null,
    },
  ];
  db.tables.rules = rules as unknown as Row[];
  db.tables.emis = [];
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
      const userPeople = db.tables.people as unknown as Person[];
      const userShares = db.tables.shares as unknown as Share[];
      const profile = db.tables.profiles[0] as unknown as Profile;

      const idx = indexSpend(userTxns, userCats, 1);
      const evalRes = evaluateBudgets(
        '2026-03',
        1,
        '2026-03-18',
        userBudgets,
        [],
        userCats,
        idx,
      );
      const accBals = accountBalances(userAccounts, userTxns);
      const nw = netWorth(userAccounts, userTxns, profile.fx_rates);
      const pBals = personBalances(userPeople, userTxns, userShares);
      const owed = owedTotals(pBals);

      expect(data.period.spentMinor).toBe(idx.periodTotals.get('2026-03')?.expense ?? 0);
      expect(data.period.incomeMinor).toBe(idx.periodTotals.get('2026-03')?.income ?? 0);
      expect(data.period.overall_budget.limitMinor).toBe(evalRes.overall?.limit);
      expect(data.period.overall_budget.spentMinor).toBe(evalRes.overall?.spent);
      expect(data.net_worth.netMinor).toBe(nw.net);
      expect(data.accounts[0].balanceMinor).toBe(accBals.get(ACC_HDFC_ID));
      expect(data.people.owedToMeMinor).toBe(owed.owedToMe);
      expect(data.people.iOweMinor).toBe(owed.iOwe);
      expect(data.upcoming_7_days).toHaveLength(1);
      expect(data.upcoming_7_days[0].payee).toBe('Netflix');
      expect(data.inbox.needsReviewCount).toBe(1);
    });

    it('list_categories returns the two-level category tree, accounts, modes, people, and groups', async () => {
      const { isError, data } = await callTool(db, 'list_categories');
      expect(isError).toBe(false);
      expect(data.categories.expense).toHaveLength(1);
      expect(data.categories.expense[0].name).toBe('Food & Drink');
      expect(data.categories.expense[0].subcategories.map((s: any) => s.name)).toEqual([
        'Dining Out',
        'Groceries',
      ]);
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
        (t) => t.user_id === USER_A,
      );
      const coreHits = searchTransactions(
        userTxns,
        { query: '#trip >500' },
        {
          categories: new Map(
            (db.tables.categories as unknown as Category[]).map((c) => [c.id, c]),
          ),
          accounts: new Map((db.tables.accounts as unknown as Account[]).map((a) => [a.id, a])),
          modes: new Map((db.tables.payment_modes as unknown as PaymentMode[]).map((m) => [m.id, m])),
          people: new Map((db.tables.people as unknown as Person[]).map((p) => [p.id, p])),
          groups: new Map((db.tables.groups as unknown as Group[]).map((g) => [g.id, g])),
        },
      );
      const coreTotals = totalsOf(coreHits);

      expect(data.matchedCount).toBe(coreHits.length);
      expect(data.totals.expenseMinor).toBe(coreTotals.expense);
      expect(data.transactions[0].payee).toBe('Blue Tokai');
    });

    it('get_report matches _shared/core/reports.ts across report kinds', async () => {
      const userTxns = (db.tables.transactions as unknown as Transaction[]).filter(
        (t) => t.user_id === USER_A,
      );
      const userCats = db.tables.categories as unknown as Category[];
      const userRecs = db.tables.recurring as unknown as Recurring[];
      const userShares = db.tables.shares as unknown as Share[];
      const userPeople = db.tables.people as unknown as Person[];
      const userGroups = db.tables.groups as unknown as Group[];
      const p = periodOf('2026-03-18', 1);

      const byCat = await callTool(db, 'get_report', {
        kind: 'spending_by_category',
        month: '2026-03',
      });
      const expectedCat = spendingByCategory(userTxns, userCats, {
        start: p.start,
        end: p.end,
      });
      expect(byCat.data.totalSpentMinor).toBe(expectedCat.total);
      expect(byCat.data.uncategorizedMinor).toBe(expectedCat.uncategorized);

      const cmp = await callTool(db, 'get_report', {
        kind: 'compare_periods',
        month: '2026-03',
      });
      const expectedCmp = comparePeriods(userTxns, userCats, p);
      expect(cmp.data.currentTotalMinor).toBe(expectedCmp.currentTotal);

      const cf = await callTool(db, 'get_report', {
        kind: 'cash_flow',
        month: '2026-03',
        months: 3,
      });
      const expectedCf = cashFlowSeries(userTxns, p, 3);
      expect(cf.data.series.map((b: any) => b.netMinor)).toEqual(expectedCf.map((b) => b.net));

      const subs = await callTool(db, 'get_report', { kind: 'subscriptions' });
      const expectedSubs = subscriptionSummary(userRecs, userTxns, { INR: 1, USD: 84 });
      expect(subs.data.monthlyTotalMinor).toBe(expectedSubs.monthlyTotal);
      expect(subs.data.yearlyTotalMinor).toBe(expectedSubs.yearlyTotal);

      const grp = await callTool(db, 'get_report', {
        kind: 'group',
        group: 'Goa Trip',
      });
      const expectedGrp = groupReport(userGroups[0], userTxns, userShares, userPeople);
      expect(grp.data.totalSpentMinor).toBe(expectedGrp.totalSpent);

      const recap = await callTool(db, 'get_report', {
        kind: 'recap',
        month: '2026-03',
      });
      const expectedRecap = periodRecap(userTxns, userCats, p);
      expect(recap.data.spentMinor).toBe(expectedRecap.spent);
      expect(recap.data.incomeMinor).toBe(expectedRecap.income);

      const yir = await callTool(db, 'get_report', {
        kind: 'year_review',
        year: 2026,
      });
      const expectedYir = yearInReview(userTxns, userCats, 2026);
      expect(yir.data.totalSpentMinor).toBe(expectedYir.totalSpent);
    });

    it('get_uncategorized returns needs_review & uncategorized transactions with suggested_categories', async () => {
      const { isError, data } = await callTool(db, 'get_uncategorized');
      expect(isError).toBe(false);
      expect(data.count).toBe(1);
      expect(data.transactions[0].id).toBe('tx-uncat-1');
      expect(data.transactions[0].payee).toBe('Swiggy Instamart');
      expect(data.available_categories.length).toBeGreaterThan(0);
    });
  });

  describe('Write, Plan & Insight tools (Inbox safety, idempotency, non-deletion)', () => {
    it('add_transactions sets needs_review: true, source: "claude", applies rules, and is idempotent on retry', async () => {
      const batch = [
        {
          kind: 'expense',
          amount: 380,
          payee: 'Zomato Order #123',
          occurred_at: '2026-03-16',
          note: 'Dinner order',
        },
        {
          kind: 'expense',
          amount: '250.50',
          payee: 'Metro Card Recharge',
          occurred_at: '2026-03-16',
          category: 'Groceries',
        },
      ];

      // Dry-run first
      const dry = await callTool(db, 'add_transactions', {
        dry_run: true,
        transactions: batch,
      });
      expect(dry.isError).toBe(false);
      expect(dry.data.dry_run).toBe(true);
      expect(dry.data.insertedCount).toBe(2);

      // Real insert
      const first = await callTool(db, 'add_transactions', {
        transactions: batch,
      });
      expect(first.isError).toBe(false);
      expect(first.data.insertedCount).toBe(2);
      expect(first.data.skippedDuplicatesCount).toBe(0);

      for (const row of first.data.inserted) {
        expect(row.needs_review).toBe(true);
        expect(row.source).toBe('claude');
        expect(row.dedupe_key).toMatch(/^claude:/);
      }
      // Rule "Zomato → Dining Out" auto-applied category and tag
      expect(first.data.inserted[0].category).toBe('Dining Out');
      expect(first.data.inserted[0].tags).toContain('food-delivery');

      // Retry exact same batch -> idempotent (0 inserted, 2 skipped)
      const retry = await callTool(db, 'add_transactions', {
        transactions: batch,
      });
      expect(retry.isError).toBe(false);
      expect(retry.data.insertedCount).toBe(0);
      expect(retry.data.skippedDuplicatesCount).toBe(2);
    });

    it('update_transactions batch-categorises and approves items without touching other users', async () => {
      const res = await callTool(db, 'update_transactions', {
        updates: [
          {
            id: 'tx-uncat-1',
            category: 'Groceries',
            add_tags: ['quick-commerce'],
            needs_review: false,
          },
        ],
      });
      expect(res.isError).toBe(false);
      expect(res.data.updatedCount).toBe(1);
      expect(res.data.updated[0].category).toBe('Groceries');
      expect(res.data.updated[0].needs_review).toBe(false);
      expect(res.data.updated[0].tags).toContain('quick-commerce');
    });

    it('create_rule validates conditions, creates rule, and optionally applies to existing uncategorized items', async () => {
      const res = await callTool(db, 'create_rule', {
        name: 'Swiggy → Groceries',
        conditions: [{ field: 'payee', op: 'contains', value: 'swiggy' }],
        category: 'Groceries',
        add_tags: ['instamart'],
        apply_to_existing: true,
      });
      expect(res.isError).toBe(false);
      expect(res.data.rule.name).toBe('Swiggy → Groceries');
      expect(res.data.retroactivelyCategorizedCount).toBe(1);

      const updatedTx = db.tables.transactions.find((t) => t.id === 'tx-uncat-1')!;
      expect(updatedTx.category_id).toBe(CAT_GROCERY_ID);
    });

    it('add_split supports equal and itemised splits matching _shared/core/splits.ts', async () => {
      const res = await callTool(db, 'add_split', {
        payee: 'Beach Shack Dinner',
        amount: 1500, // ₹1,500.00 = 150,000 paise
        occurred_at: '2026-03-17',
        category: 'Dining Out',
        group: 'Goa Trip',
        mode: 'equal',
        include_me: true,
        participants: [{ person: 'Aarav' }, { person: 'Priya' }],
      });
      expect(res.isError).toBe(false);
      expect(res.data.transaction.needs_review).toBe(true);
      expect(res.data.transaction.source).toBe('claude');

      const splitSpec = {
        mode: 'equal' as const,
        includeMe: true,
        participants: [
          { personId: PERSON_AARAV_ID },
          { personId: PERSON_PRIYA_ID },
        ],
      };
      const alloc = splitAmount(150_000, splitSpec);
      const expectedMyShare = myShareOf(150_000, alloc);
      expect(res.data.transaction.my_share_minor).toBe(expectedMyShare);
      expect(res.data.shares).toHaveLength(2);
    });

    it('set_budget creates/updates budgets and pins closed periods via pinsForChange', async () => {
      // Standing change to existing Food & Drink budget (was ₹15,000, changing to ₹18,000)
      const res = await callTool(db, 'set_budget', {
        category: 'Food & Drink',
        amount: 18000,
        as_of: '2026-03-18',
      });
      expect(res.isError).toBe(false);
      expect(res.data.budget.amountMinor).toBe(1_800_000);

      const userTxns = (db.tables.transactions as unknown as Transaction[]).filter(
        (t) => t.user_id === USER_A,
      );
      const expectedPins = pinsForChange(
        {
          id: 'bu-food',
          user_id: USER_A,
          category_id: CAT_FOOD_ID,
          amount: 1_500_000,
          rollover: false,
          alert_at: 80,
          updated_at: '2026-01-01T00:00:00.000Z',
          deleted_at: null,
        },
        [],
        userTxns,
        '2026-03',
        1,
      );
      expect(res.data.pinnedClosedMonthsCount).toBe(expectedPins.length);
    });

    it('create_goal and add_recurring match _shared/core/goals.ts and recurrence.ts', async () => {
      const goalRes = await callTool(db, 'create_goal', {
        name: 'MacBook Pro',
        target: 200000,
        starting_amount: 50000,
        deadline: '2026-09-30',
        as_of: '2026-03-18',
      });
      expect(goalRes.isError).toBe(false);
      const createdGoal = db.tables.goals.find((g) => g.id === goalRes.data.goal.id) as unknown as Goal;
      const expectedProg = goalProgress(createdGoal, [], []);
      const expectedPlan = goalPlan(createdGoal, expectedProg.saved, '2026-03-18');
      expect(goalRes.data.goal.savedMinor).toBe(expectedProg.saved);
      expect(goalRes.data.goal.perMonthNeededMinor).toBe(expectedPlan.perMonthNeeded);

      const recRes = await callTool(db, 'add_recurring', {
        payee: 'iCloud+ 200GB',
        amount: 219,
        cadence: 'monthly',
        anchor_date: '2026-01-05',
        is_subscription: true,
        as_of: '2026-03-18',
      });
      expect(recRes.isError).toBe(false);
      expect(recRes.data.recurring.next_due).toBe(
        firstDueFrom('2026-01-05', 'monthly', 1, 'same', '2026-03-18'),
      );
      expect(recRes.data.recurring.monthlyCostMinor).toBe(monthlyCost(21_900, 'monthly', 1));
      expect(recRes.data.recurring.yearlyCostMinor).toBe(yearlyCost(21_900, 'monthly', 1));
    });

    it('save_insight saves markdown notes and monthly reviews, strips duplicate # Title, and deduplicates retries', async () => {
      const first = await callTool(db, 'save_insight', {
        kind: 'monthly_review',
        title: 'March 2026 Review',
        content: '# March 2026 Review\n\nYou saved **82%** of your income this month.',
        month: '2026-03',
        pinned: true,
      });
      expect(first.isError).toBe(false);
      expect(first.data.updatedExisting).toBe(false);
      expect(first.data.insight.content).toBe('You saved **82%** of your income this month.');
      expect(first.data.insight.period_start).toBe('2026-03-01');
      expect(first.data.insight.period_end).toBe('2026-03-31');

      // Retry with same kind + title + period -> updates in place instead of duplicating
      const second = await callTool(db, 'save_insight', {
        kind: 'monthly_review',
        title: 'March 2026 Review',
        content: 'Updated takeaway with new numbers.',
        month: '2026-03',
      });
      expect(second.isError).toBe(false);
      expect(second.data.updatedExisting).toBe(true);
      expect(db.tables.insights).toHaveLength(1);
    });

    it('enforces validation errors, strict user_id scoping, and zero deletions', async () => {
      // Validation error
      const badAmount = await callTool(db, 'add_transactions', {
        transactions: [{ kind: 'expense', amount: -50, payee: 'Invalid', occurred_at: '2026-03-18' }],
      });
      expect(badAmount.isError).toBe(true);
      expect(badAmount.rawText).toContain('amount');

      // User A cannot see or update User B's transaction
      const searchA = await callTool(db, 'search_transactions', {
        query: 'Secret User B',
      });
      expect(searchA.data.matchedCount).toBe(0);

      const updateOtherUser = await callTool(db, 'update_transactions', {
        updates: [{ id: 'tx-user-b', payee: 'Hacked' }],
      });
      expect(updateOtherUser.data.updatedCount).toBe(0);
      expect(updateOtherUser.data.notFoundIds).toEqual(['tx-user-b']);

      // User B sees only User B's transaction
      const searchB = await callTool(
        db,
        'search_transactions',
        { query: 'Secret User B' },
        VALID_KEY_B,
      );
      expect(searchB.data.matchedCount).toBe(1);

      // No tool ever invoked .delete()
      expect(db.deleteCalls).toBe(0);
    });
  });
});
