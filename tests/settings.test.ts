import { describe, expect, it, vi } from 'vitest';
import {
  convertCurrencyMinor,
  canChangeBaseCurrency,
  type FxRow,
  lookupFallbackRate,
  lookupFxRate,
} from '../src/features/settings/fx';
import {
  privateExpressionText,
  privateMoneyText,
  quickAddSpokenAmount,
  spokenAmountText,
} from '../src/features/settings/privacy';
import { computeDataCounts, deleteCloudData } from '../src/features/settings/DataSettings';
import { emptyRows } from '../src/data/store';

vi.mock('../supabase/functions/_shared/server.ts', () => ({
  adminClient: () => {
    throw new Error('no real client in tests');
  },
  json: (data: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(data), init),
  safeEqual: (a: string, b: string) => a === b,
  secret: async () => null,
  serverError: () => new Response('{}', { status: 500 }),
  vapidKeys: async () => ({}),
}));

type Admin = unknown;
interface Due {
  key: string;
  title: string;
  body: string;
  url: string;
  tag: string;
}
interface Ctx {
  admin: Admin;
  userId: string;
  profile: {
    id: string;
    timezone: string;
    base_currency: string;
    month_start_day: number;
    number_format: 'indian';
    settings: Record<string, unknown>;
  };
  now: { date: string; minutes: number; weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7 };
  nowMs: number;
  sent: ReadonlySet<string>;
}
type Kind = (ctx: Ctx) => Promise<Due[]>;

interface TickWaveIModule {
  dailyNudgeAt(settings: Record<string, unknown>): number;
  lowBalanceThreshold(settings: Record<string, unknown>): number | Readonly<Record<string, number>>;
  dueFor(ctx: Ctx, kinds?: Kind[]): Promise<Due[]>;
  syncFxRates(
    admin: Admin,
    nowMs: number,
    fetchFn?: typeof fetch,
  ): Promise<{ day: string; count: number; skipped?: boolean }>;
  budgetsKind: Kind;
  lowBalanceKind: Kind;
  cardDueKind: Kind;
  dailyNudgeKind: Kind;
  weeklyDigestKind: Kind;
  monthlyRecapKind: Kind;
  capturesKind: Kind;
}

const TICK = '../supabase/functions/api/tick.ts';
const {
  budgetsKind,
  capturesKind,
  cardDueKind,
  dailyNudgeAt,
  dailyNudgeKind,
  dueFor,
  lowBalanceKind,
  lowBalanceThreshold,
  monthlyRecapKind,
  syncFxRates,
  weeklyDigestKind,
} = (await import(/* @vite-ignore */ TICK)) as TickWaveIModule;

const sampleRows: FxRow[] = [
  { day: '2026-11-05', base: 'USD', quote: 'INR', rate: 84.0 },
  { day: '2026-11-07', base: 'USD', quote: 'INR', rate: 84.5 },
  { day: '2026-11-07', base: 'INR', quote: 'EUR', rate: 0.011 },
];

describe('FX rate lookup and conversion', () => {
  it('resolves identity, direct, inverse, dated and triangulated rates', () => {
    expect(lookupFxRate(sampleRows, 'INR', 'INR')).toEqual({ rate: 1, day: null });
    expect(lookupFxRate(sampleRows, 'USD', 'INR')).toEqual({ rate: 84.5, day: '2026-11-07' });
    expect(lookupFxRate(sampleRows, 'USD', 'INR', '2026-11-06')).toEqual({
      rate: 84.0,
      day: '2026-11-05',
    });

    // Inverse lookup (EUR -> INR from INR -> EUR)
    const eurToInr = lookupFxRate(sampleRows, 'EUR', 'INR');
    expect(eurToInr?.day).toBe('2026-11-07');
    expect(eurToInr?.rate).toBeCloseTo(90.909091, 4);

    // Triangulated lookup (USD -> EUR via INR)
    const usdToEur = lookupFxRate(sampleRows, 'USD', 'EUR');
    expect(usdToEur?.day).toBe('2026-11-07');
    expect(usdToEur?.rate).toBeCloseTo(84.5 * 0.011, 5);
  });

  it('converts minor units across two-decimal and zero-decimal currencies', () => {
    // $10.00 (1,000 cents) at 84.5 -> ₹845.00 (84,500 paise)
    expect(convertCurrencyMinor(1_000, 'USD', 'INR', 84.5)).toBe(84_500);
    // ¥1,000 (1,000 minor units since JPY has 0 decimals) at 0.55 -> ₹550.00 (55,000 paise)
    expect(convertCurrencyMinor(1_000, 'JPY', 'INR', 0.55)).toBe(55_000);
    expect(lookupFallbackRate('USD', 'INR')).toBeGreaterThan(70);
  });
});

describe('amount privacy and base-currency safety', () => {
  it('masks Quick Add plain-text amounts and accessibility labels when privacy is enabled', () => {
    expect(privateMoneyText(42_500, 'INR', 'indian', true)).toBe('₹••••');
    expect(spokenAmountText(42_500, 'INR', true)).toBe('Amount hidden');
    expect(privateExpressionText('₹42,500', true, true)).toBe('••••');
    expect(privateExpressionText('₹42,500', true, false)).toBe('₹42,500');
    expect(quickAddSpokenAmount(42_500, 'INR', true, true)).toBe('Amount hidden');
    expect(quickAddSpokenAmount(0, 'INR', true, true)).toBe('Amount hidden');
    expect(privateMoneyText(42_500, 'INR', 'indian', false)).toBe('₹425');
    expect(spokenAmountText(42_500, 'INR', false)).toBe('425 rupees');
  });

  it('allows changing base only when no unconverted base-denominated history exists', () => {
    expect(canChangeBaseCurrency('INR', 'INR', true)).toBe(true);
    expect(canChangeBaseCurrency('INR', 'USD', false)).toBe(true);
    expect(canChangeBaseCurrency('INR', 'USD', true)).toBe(false);
  });
});

describe('computeDataCounts', () => {
  it('separates live rows from Recently deleted rows across synced tables', () => {
    const rows = emptyRows();
    rows.accounts = {
      a1: { id: 'a1', user_id: 'u', deleted_at: null } as never,
      a2: { id: 'a2', user_id: 'u', deleted_at: '2026-11-01T00:00:00Z' } as never,
    };
    rows.transactions = {
      t1: { id: 't1', user_id: 'u', deleted_at: null } as never,
      t2: { id: 't2', user_id: 'u', deleted_at: null } as never,
    };
    const counts = computeDataCounts({ rows });
    expect(counts.accounts).toBe(1);
    expect(counts.transactions).toBe(2);
    expect(counts.recentlyDeleted).toBe(1);
    expect(counts.totalLive).toBe(3);
  });
});

describe('cloud data deletion', () => {
  it('fails visibly before clearing local state when there is no session token', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(deleteCloudData(null, 'https://api.example.test', fetcher)).rejects.toThrow(
      'Your session could not be verified. Sign in again before deleting cloud data.',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});

// ─── tick Wave I kinds & FX sync ────────────────────────────────────────────

type Row = Record<string, unknown>;

class FakeDb {
  tables: Record<string, Row[]> = {
    profiles: [],
    budgets: [],
    budget_overrides: [],
    categories: [],
    transactions: [],
    transaction_lines: [],
    accounts: [],
    settlements: [],
    fx_rates: [],
  };

  from(table: string) {
    const db = this;
    const filters: Array<(r: Row) => boolean> = [];
    let op: 'select' | 'upsert' | 'delete' = 'select';
    let payload: Row[] = [];
    let limitCount: number | null = null;
    let rangeFrom: number | null = null;
    let rangeTo: number | null = null;

    const run = async (): Promise<{ data: Row[] | null; error: null }> => {
      const list = (db.tables[table] ??= []);
      if (op === 'upsert') {
        for (const r of payload) list.push({ ...r });
        return { data: payload, error: null };
      }
      if (op === 'delete') {
        const deleted = list.filter((r) => filters.every((f) => f(r)));
        db.tables[table] = list.filter((r) => !filters.every((f) => f(r)));
        return { data: deleted.map((r) => ({ ...r })), error: null };
      }
      let out = list.filter((r) => filters.every((f) => f(r)));
      if (rangeFrom !== null && rangeTo !== null) {
        out = out.slice(rangeFrom, rangeTo + 1);
      } else if (limitCount !== null) {
        out = out.slice(0, limitCount);
      }
      return { data: out.map((r) => ({ ...r })), error: null };
    };

    const builder = {
      select: () => builder,
      upsert: (rows: Row | Row[]) => {
        op = 'upsert';
        payload = Array.isArray(rows) ? rows : [rows];
        return builder;
      },
      delete: () => {
        op = 'delete';
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (r[col] ?? null) === val);
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        const s = new Set(vals);
        filters.push((r) => s.has(r[col]));
        return builder;
      },
      gte: (col: string, val: string) => {
        filters.push((r) => String(r[col] ?? '') >= val);
        return builder;
      },
      lte: (col: string, val: string) => {
        filters.push((r) => String(r[col] ?? '') <= val);
        return builder;
      },
      lt: (col: string, val: string) => {
        filters.push((r) => String(r[col] ?? '') < val);
        return builder;
      },
      order: (_col: string, _opts?: { ascending: boolean }) => builder,
      range: (from: number, to: number) => {
        rangeFrom = from;
        rangeTo = to;
        return builder;
      },
      limit: (n: number) => {
        limitCount = n;
        return builder;
      },
      // biome-ignore lint/suspicious/noThenProperty: Supabase query builder is thenable
      then: (onFulfilled: (v: { data: Row[] | null; error: null }) => unknown, onRejected?: (e: unknown) => unknown) =>
        run().then(onFulfilled, onRejected),
    };
    return builder;
  }
}

const USER = 'user-1';

function makeCtx(
  db: FakeDb,
  date: string,
  minutes = 9 * 60 + 5,
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7 = 1,
  settings: Record<string, unknown> = {},
): Ctx {
  return {
    admin: db,
    userId: USER,
    profile: {
      id: USER,
      timezone: 'Asia/Kolkata',
      base_currency: 'INR',
      month_start_day: 1,
      number_format: 'indian',
      settings,
    },
    now: { date, minutes, weekday },
    nowMs: Date.parse(`${date}T04:00:00Z`),
    sent: new Set(),
  };
}

describe('tick Wave I notification kinds & syncFxRates', () => {
  it('parses dailyNudgeAt and lowBalanceThreshold settings safely', () => {
    expect(dailyNudgeAt({})).toBe(21 * 60);
    expect(dailyNudgeAt({ daily_nudge_time: '20:30' })).toBe(20 * 60 + 30);
    expect(dailyNudgeAt({ daily_nudge_time: 'bad' })).toBe(21 * 60);
    expect(lowBalanceThreshold({})).toBe(100_000);
    expect(lowBalanceThreshold({ low_balance_threshold: 250_000 })).toBe(250_000);
  });

  it('evaluates budgets, low balance, card due, daily nudge, weekly digest, monthly recap and captures in tick', async () => {
    const db = new FakeDb();
    db.tables.categories = [
      { id: 'food', user_id: USER, deleted_at: null, parent_id: null, name: 'Food & Dining', kind: 'expense', budget_type: 'flexible', position: 0 },
    ];
    db.tables.budgets = [
      { id: 'b1', user_id: USER, deleted_at: null, category_id: 'food', amount: 1_000_000, rollover: false, starts_on: '2026-01-01' },
    ];
    db.tables.accounts = [
      {
        id: 'bank1',
        user_id: USER,
        deleted_at: null,
        archived: false,
        name: 'HDFC Bank',
        type: 'bank',
        currency: 'INR',
        opening_balance: 900_000,
        opening_date: '2026-01-01',
      },
      {
        id: 'card1',
        user_id: USER,
        deleted_at: null,
        archived: false,
        name: 'Axis Card',
        type: 'credit_card',
        currency: 'INR',
        opening_balance: -300_000,
        opening_date: '2026-10-01',
        statement_day: 20,
        due_day: 8,
        credit_limit: 5_000_000,
      },
    ];
    db.tables.transactions = [
      {
        id: 'tx1',
        user_id: USER,
        deleted_at: null,
        created_at: '2026-11-06T03:45:00Z',
        kind: 'expense',
        amount: 850_000,
        currency: 'INR',
        fx_rate: 1,
        amount_base: 850_000,
        account_id: 'bank1',
        category_id: 'food',
        payee: 'BigBasket',
        source: 'shortcut',
        occurred_at: '2026-11-06T03:30:00Z',
        exclude_from_budget: false,
      },
    ];

    const due = await dueFor(makeCtx(db, '2026-11-06', 10 * 60, 5), [
      budgetsKind,
      lowBalanceKind,
      cardDueKind,
      capturesKind,
    ]);
    expect(due.map((d) => d.key)).toEqual([
      'budget:b1:2026-11-01:80',
      'low_balance:bank1:2026-11-06',
      'card_due:card1:2026-11-08',
      'capture:tx1:created',
    ]);

    // Daily nudge: nothing logged on 2026-11-07 at 21:05 -> fires; on 2026-11-06 -> suppressed.
    expect((await dueFor(makeCtx(db, '2026-11-06', 21 * 60 + 5, 5), [dailyNudgeKind])).length).toBe(0);
    expect((await dueFor(makeCtx(db, '2026-11-07', 21 * 60 + 5, 6), [dailyNudgeKind])).map((d) => d.key)).toEqual([
      'daily_nudge:self:2026-11-07',
    ]);

    // Weekly digest on Sunday 2026-11-08
    expect((await dueFor(makeCtx(db, '2026-11-08', 10 * 60, 7), [weeklyDigestKind])).map((d) => d.key)).toEqual([
      'weekly_digest:self:2026-11-08',
    ]);

    // Monthly recap on 2026-12-01 (covering 2026-11)
    expect((await dueFor(makeCtx(db, '2026-12-01', 10 * 60, 2), [monthlyRecapKind])).map((d) => d.key)).toEqual([
      'monthly_recap:self:2026-11',
    ]);
  });

  it('paginates transaction rows in budgetsKind when there are over 1,000 transactions', async () => {
    const db = new FakeDb();
    db.tables.budgets = [{ id: 'b1', user_id: USER, category_id: null, amount: 200_000, starts_on: '2026-11-01', rollover: false, deleted_at: null }];
    db.tables.categories = [{ id: 'c1', user_id: USER, name: 'Food', kind: 'expense', deleted_at: null }];
    db.tables.budget_overrides = [];
    db.tables.transaction_lines = [];
    db.tables.transactions = [];
    for (let i = 0; i < 1100; i++) {
      db.tables.transactions.push({
        id: `tx-stress-${i}`,
        user_id: USER,
        deleted_at: null,
        created_at: '2026-11-02T10:00:00Z',
        kind: 'expense',
        amount: 150,
        amount_base: 150,
        currency: 'INR',
        occurred_at: '2026-11-02T10:00:00Z',
        category_id: 'c1',
      });
    }

    const due = await dueFor(makeCtx(db, '2026-11-02', 10 * 60, 1), [budgetsKind]);
    expect(due.map((d) => d.key)).toEqual(['budget:b1:2026-11-01:80']);
  });

  it('finds recent captures even when their transaction date is older than the capture', async () => {
    const db = new FakeDb();
    db.tables.transactions = [
      {
        id: 'older-txn',
        user_id: USER,
        deleted_at: null,
        created_at: '2026-11-06T03:45:00Z',
        kind: 'expense',
        amount: 24_000,
        currency: 'INR',
        payee: 'Cafe',
        source: 'sms',
        category_id: null,
        occurred_at: '2026-11-04T08:30:00Z',
      },
    ];

    const due = await dueFor(makeCtx(db, '2026-11-06', 10 * 60, 5), [capturesKind]);
    expect(due.map((n) => n.key)).toEqual(['capture:older-txn:created']);
  });

  it('syncs FX rates from frankfurter.app once per day and skips when already present', async () => {
    const db = new FakeDb();
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      return new Response(
        JSON.stringify({
          amount: 1,
          base: 'INR',
          date: '2026-11-07',
          rates: { USD: 0.0119, EUR: 0.011 },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const nowMs = Date.parse('2026-11-07T01:00:00Z');
    const first = await syncFxRates(db, nowMs, fakeFetch);
    expect(first).toEqual({ day: '2026-11-07', count: 4 });
    expect(db.tables.fx_rates).toHaveLength(5);
    expect(db.tables.fx_rates).toContainEqual({ day: '2026-11-07', base: 'INR', quote: 'INR', rate: 1 });

    const second = await syncFxRates(db, nowMs + 60_000, fakeFetch);
    expect(second).toEqual({ day: '2026-11-07', count: 0, skipped: true });
    expect(calls).toBe(1);
  });

  it('stores stale provider rates only on their provider date and marks the current day without carrying them forward', async () => {
    const db = new FakeDb();
    db.tables.fx_rates = [
      { day: '2026-11-07', base: 'INR', quote: 'USD', rate: 0.012 },
      { day: '2026-11-07', base: 'USD', quote: 'INR', rate: 83.3333333333 },
    ];
    const fakeFetch = (async () => new Response(
      JSON.stringify({ base: 'INR', date: '2026-11-06', rates: { USD: 0.0119, EUR: 0.011 } }),
      { status: 200 },
    )) as unknown as typeof fetch;

    const result = await syncFxRates(db, Date.parse('2026-11-07T01:00:00Z'), fakeFetch);
    expect(result).toEqual({ day: '2026-11-07', count: 4 });
    expect(db.tables.fx_rates.filter((r) => r.day === '2026-11-07')).toEqual([
      { day: '2026-11-07', base: 'INR', quote: 'INR', rate: 1 },
    ]);
    expect(db.tables.fx_rates.filter((r) => r.day === '2026-11-06')).toHaveLength(4);

    const second = await syncFxRates(db, Date.parse('2026-11-07T01:01:00Z'), fakeFetch);
    expect(second).toEqual({ day: '2026-11-07', count: 0, skipped: true });
  });
});
