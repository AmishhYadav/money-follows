// The tick handler's recurring auto-post and notification kinds, run against a small in-memory
// stand-in for the Supabase client (PostgREST filters, the transactions_dedupe unique index and
// the notification_log primary key). server.ts is mocked: it imports the Deno-only npm: client.

import { describe, expect, it, vi } from 'vitest';
import type { Goal, Profile, Recurring } from '@core/types.ts';
import { emptyRows, markSending, useDB } from '@/data/store';
import { markPaid, MissingFxRateError } from '@/features/recurring/data';
import { mergeFxRows } from '@/features/settings/fx';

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

// Loaded by a computed path so `tsc` (which can't resolve Deno's npm: imports) doesn't follow it;
// `deno check` covers its types. The shapes used here are spelled out below.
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
  profile: { id: string; timezone: string; base_currency: string; month_start_day: number; number_format: 'indian'; settings: Record<string, unknown> };
  now: { date: string; minutes: number; weekday: 1 };
  nowMs: number;
  sent: ReadonlySet<string>;
}
type Kind = (ctx: Ctx) => Promise<Due[]>;
interface TickModule {
  autoPost(admin: Admin, nowMs: number): Promise<{ posted: number; duplicates: number; advanced: number; skipped: number }>;
  dueFor(ctx: Ctx, kinds?: Kind[]): Promise<Due[]>;
  claim(admin: Admin, userId: string, due: Due[]): Promise<Due[]>;
  remindAt(settings: Record<string, unknown>): number;
  billsKind: Kind;
  goalsKind: Kind;
  iouKind: Kind;
}
const TICK = '../supabase/functions/api/tick.ts';
const { autoPost, billsKind, claim, dueFor, goalsKind, iouKind, remindAt } = (await import(/* @vite-ignore */ TICK)) as TickModule;

// ─── fake database ──────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

class FakeDb {
  tables: Record<string, Row[]> = {};
  /** Make the next update on a table fail (a crash between insert and advance). */
  failNextUpdate = new Set<string>();
  calls: string[] = [];

  from(table: string) {
    this.tables[table] ??= [];
    return new Query(this, table);
  }

  rows(table: string) {
    return (this.tables[table] ??= []);
  }
}

class Query implements PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> {
  private filters: Filter[] = [];
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: Row | Row[] | null = null;
  private orderBy: { col: string; asc: boolean } | null = null;
  private max: number | null = null;
  private rangeFrom: number | null = null;
  private rangeTo: number | null = null;
  private opts: { onConflict?: string; ignoreDuplicates?: boolean } = {};

  constructor(private db: FakeDb, private table: string) {}

  select(_cols?: string) {
    if (this.op === 'select') this.op = 'select';
    return this;
  }
  insert(row: Row) {
    this.op = 'insert';
    this.payload = row;
    return this;
  }
  update(patch: Row) {
    this.op = 'update';
    this.payload = patch;
    return this;
  }
  upsert(rows: Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert';
    this.payload = rows;
    this.opts = opts;
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => r[col] === v);
    return this;
  }
  is(col: string, v: unknown) {
    this.filters.push((r) => (r[col] ?? null) === v);
    return this;
  }
  lte(col: string, v: string) {
    this.filters.push((r) => r[col] != null && String(r[col]) <= v);
    return this;
  }
  gte(col: string, v: string) {
    this.filters.push((r) => r[col] != null && String(r[col]) >= v);
    return this;
  }
  lt(col: string, v: string) {
    this.filters.push((r) => r[col] != null && String(r[col]) < v);
    return this;
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]));
    return this;
  }
  order(col: string, o: { ascending: boolean }) {
    this.orderBy = { col, asc: o.ascending };
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  range(from: number, to: number) {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  private run(): { data: unknown; error: { code?: string; message: string } | null } {
    const rows = this.db.rows(this.table);
    const match = (r: Row) => this.filters.every((f) => f(r));
    this.db.calls.push(`${this.op}:${this.table}`);
    if (this.op === 'select') {
      let out = rows.filter(match).map((r) => ({ ...r }));
      if (this.orderBy) {
        const { col, asc } = this.orderBy;
        out.sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
      }
      if (this.rangeFrom !== null && this.rangeTo !== null) {
        out = out.slice(this.rangeFrom, this.rangeTo + 1);
      } else if (this.max !== null) {
        out = out.slice(0, this.max);
      }
      return { data: out, error: null };
    }
    if (this.op === 'insert') {
      const row = this.payload as Row;
      if (this.table === 'transactions' && row.dedupe_key) {
        // transactions_dedupe: unique (user_id, dedupe_key) where dedupe_key is not null and deleted_at is null
        if (rows.some((r) => r.user_id === row.user_id && r.dedupe_key === row.dedupe_key && !r.deleted_at)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "transactions_dedupe"' } };
        }
      }
      rows.push({ ...row });
      return { data: null, error: null };
    }
    if (this.op === 'update') {
      if (this.db.failNextUpdate.delete(this.table)) return { data: null, error: { message: 'connection reset' } };
      for (const r of rows) if (match(r)) Object.assign(r, this.payload);
      return { data: null, error: null };
    }
    if (this.op === 'upsert') {
      const keys = (this.opts.onConflict ?? 'id').split(',');
      const won: Row[] = [];
      for (const row of this.payload as Row[]) {
        const clash = rows.find((r) => keys.every((k) => r[k] === row[k]));
        if (clash) continue;
        const stored = { sent_at: new Date().toISOString(), ...row };
        rows.push(stored);
        won.push(stored);
      }
      return { data: won, error: null };
    }
    const keep = rows.filter((r) => !match(r));
    this.db.tables[this.table] = keep;
    return { data: null, error: null };
  }

  then<A, B>(ok?: ((v: { data: unknown; error: { code?: string; message: string } | null }) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve(this.run()).then(ok, fail);
  }
}

// ─── fixtures ───────────────────────────────────────────────────────────────

const USER = 'u1';

function rule(o: Partial<Recurring> = {}): Recurring {
  return {
    id: 'spotify',
    user_id: USER,
    deleted_at: null,
    kind: 'subscription',
    name: 'Spotify',
    amount: 11_900,
    currency: 'INR',
    account_id: 'card',
    to_account_id: null,
    category_id: 'subs',
    payee_id: null,
    mode_id: 'cc',
    freq: 'monthly',
    interval: 1,
    anchor_date: '2026-01-09',
    day_rule: 'same',
    next_due: '2026-11-09',
    ends_on: null,
    auto_post: true,
    remind_days: 1,
    trial_ends_on: null,
    status: 'active',
    loan_id: null,
    price_history: [],
    note: null,
    ...o,
  };
}

function setup(rules: Recurring[], settings: Record<string, unknown> = {}) {
  const db = new FakeDb();
  db.tables.profiles = [{ id: USER, timezone: 'Asia/Kolkata', base_currency: 'INR', month_start_day: 1, number_format: 'indian', settings }];
  db.tables.recurrings = rules.map((r) => ({ ...r }));
  db.tables.transactions = [];
  return db;
}

/** A UTC instant from an Asia/Kolkata wall clock (IST = UTC+5:30). */
const ist = (date: string, time: string) => Date.parse(`${date}T${time}:00+05:30`);
const admin = (db: FakeDb): Admin => db;

// ─── auto-post ──────────────────────────────────────────────────────────────

describe('auto-post', () => {
  it('posts on the due date at the reminder time in the owner timezone, not before', async () => {
    const db = setup([rule()]);
    // 9 Nov 08:59 IST (03:29 UTC): due today, but before 9:00.
    expect((await autoPost(admin(db), ist('2026-11-09', '08:59'))).posted).toBe(0);
    expect(db.rows('transactions')).toHaveLength(0);
    // 8 Nov 23:00 UTC is already 9 Nov 04:30 in Kolkata: still before 9:00.
    expect((await autoPost(admin(db), Date.parse('2026-11-08T23:00:00Z'))).posted).toBe(0);

    const r = await autoPost(admin(db), ist('2026-11-09', '09:00'));
    expect(r).toMatchObject({ posted: 1, advanced: 1 });
    const [t] = db.rows('transactions');
    expect(t).toMatchObject({
      user_id: USER,
      kind: 'expense',
      amount: 11_900,
      amount_base: 11_900,
      source: 'recurring',
      recurring_id: 'spotify',
      dedupe_key: 'recurring:spotify:2026-11-09',
      needs_review: false,
      deleted_at: null,
      occurred_at: '2026-11-09T03:30:00.000Z',
    });
    expect(db.rows('recurrings')[0].next_due).toBe('2026-12-09');
  });

  it('never posts twice when run twice, or when ticks overlap', async () => {
    const db = setup([rule()]);
    const at = ist('2026-11-09', '09:05');
    await Promise.all([autoPost(admin(db), at), autoPost(admin(db), at)]);
    await autoPost(admin(db), at + 60_000);
    expect(db.rows('transactions')).toHaveLength(1);
    expect(db.rows('recurrings')[0].next_due).toBe('2026-12-09');
  });

  it('heals a crash between posting and advancing without a second transaction', async () => {
    const db = setup([rule()]);
    db.failNextUpdate.add('recurrings');
    await autoPost(admin(db), ist('2026-11-09', '09:01'));
    expect(db.rows('transactions')).toHaveLength(1);
    expect(db.rows('recurrings')[0].next_due).toBe('2026-11-09'); // the advance failed
    const r = await autoPost(admin(db), ist('2026-11-09', '09:02'));
    expect(r).toMatchObject({ posted: 0, duplicates: 1, advanced: 1 });
    expect(db.rows('transactions')).toHaveLength(1);
    expect(db.rows('recurrings')[0].next_due).toBe('2026-12-09');
  });

  it('does not post an occurrence the owner already marked paid', async () => {
    const db = setup([rule()]);
    db.rows('transactions').push({ id: 'mine', user_id: USER, dedupe_key: 'recurring:spotify:2026-11-09', deleted_at: null });
    const r = await autoPost(admin(db), ist('2026-11-09', '10:00'));
    expect(r.duplicates).toBe(1);
    expect(db.rows('transactions')).toHaveLength(1);
  });

  it('catches up missed occurrences after an outage, the 31st landing on month ends', async () => {
    const db = setup([rule({ anchor_date: '2026-01-31', next_due: '2026-09-30' })]);
    await autoPost(admin(db), ist('2026-11-01', '12:00'));
    expect(db.rows('transactions').map((t) => t.dedupe_key)).toEqual(['recurring:spotify:2026-09-30', 'recurring:spotify:2026-10-31']);
    expect(db.rows('recurrings')[0].next_due).toBe('2026-11-30');
  });

  it('skips manual, paused, deleted and future rules, and other users are untouched', async () => {
    const db = setup([
      rule({ id: 'manual', auto_post: false }),
      rule({ id: 'paused', status: 'paused' }),
      rule({ id: 'gone', deleted_at: '2026-11-01T00:00:00Z' }),
      rule({ id: 'later', next_due: '2026-11-20' }),
    ]);
    expect((await autoPost(admin(db), ist('2026-11-09', '12:00'))).posted).toBe(0);
    expect(db.rows('transactions')).toHaveLength(0);
  });

  it('ends a rule after its last occurrence', async () => {
    const db = setup([rule({ kind: 'emi', to_account_id: 'loan', anchor_date: '2026-01-09', ends_on: '2026-11-09' })]);
    await autoPost(admin(db), ist('2026-11-09', '12:00'));
    expect(db.rows('transactions')[0]).toMatchObject({ kind: 'transfer', to_account_id: 'loan', category_id: null });
    expect(db.rows('recurrings')[0]).toMatchObject({ next_due: '2026-11-10', status: 'cancelled' });
  });

  it('honours the reminder time and the review setting', async () => {
    const db = setup([rule()], { reminder_time: '07:30', review_recurring: true });
    await autoPost(admin(db), ist('2026-11-09', '07:31'));
    expect(db.rows('transactions')[0]).toMatchObject({ needs_review: true, occurred_at: '2026-11-09T02:00:00.000Z' });
    expect(remindAt({ reminder_time: 'nonsense' })).toBe(9 * 60);
  });

  it('converts a foreign rule at the last rate used, for review; skips when there is none', async () => {
    const db = setup([rule({ id: 'icloud', currency: 'USD', amount: 99 })]);
    expect((await autoPost(admin(db), ist('2026-11-09', '12:00'))).skipped).toBe(1);
    expect(db.rows('transactions')).toHaveLength(0);
    db.rows('transactions').push({ id: 'old', user_id: USER, currency: 'USD', fx_rate: 84, occurred_at: '2026-10-01T00:00:00Z', deleted_at: null });
    await autoPost(admin(db), ist('2026-11-09', '12:01'));
    expect(db.rows('transactions').find((t) => t.recurring_id === 'icloud')).toMatchObject({ amount: 99, amount_base: 8_316, fx_rate: 84, needs_review: true });
  });

  it('records a free trial occurrence as nothing and moves on', async () => {
    const db = setup([rule({ anchor_date: '2026-10-09', next_due: '2026-10-09', trial_ends_on: '2026-11-09' })]);
    await autoPost(admin(db), ist('2026-11-09', '12:00'));
    expect(db.rows('transactions').map((t) => t.dedupe_key)).toEqual(['recurring:spotify:2026-11-09']);
  });
});

// ─── notifications ──────────────────────────────────────────────────────────

function ctxFor(db: FakeDb, date: string, minutes: number, sent: string[] = [], settings: Record<string, unknown> = {}): Ctx {
  return {
    admin: admin(db),
    userId: USER,
    profile: { id: USER, timezone: 'Asia/Kolkata', base_currency: 'INR', month_start_day: 1, number_format: 'indian' as const, settings },
    now: { date, minutes, weekday: 1 as const },
    nowMs: 0,
    sent: new Set(sent),
  };
}

describe('notification kinds', () => {
  it('sends a bill reminder once: claimed keys are never sent again', async () => {
    const db = setup([rule({ id: 'rent', name: 'PG rent', kind: 'bill', auto_post: false, amount: 800_000, remind_days: 2 })]);
    db.tables.notification_log = [];
    const first = await claim(admin(db), USER, await dueFor(ctxFor(db, '2026-11-07', 9 * 60), [billsKind]));
    expect(first.map((n) => n.key)).toEqual(['bill:rent:2026-11-09']);
    expect(first[0].title).toBe('PG rent is due in 2 days');
    // A second, overlapping tick finds the key claimed.
    const again = await claim(admin(db), USER, await dueFor(ctxFor(db, '2026-11-07', 9 * 60 + 1), [billsKind]));
    expect(again).toEqual([]);
    expect(db.rows('notification_log')).toHaveLength(1);
  });

  it('masks amounts when the owner asks', async () => {
    const db = setup([rule({ id: 'rent', name: 'PG rent', kind: 'bill', auto_post: false, amount: 800_000, remind_days: 2 })]);
    const [n] = await dueFor(ctxFor(db, '2026-11-07', 9 * 60, [], { hide_amounts_in_notifications: true }), [billsKind]);
    expect(n.body).toContain('₹••••');
    expect(n.body).not.toContain('8,000');
  });

  it('only reads the owner rows', async () => {
    const db = setup([rule({ id: 'theirs', user_id: 'someone-else', auto_post: false, remind_days: 2 })]);
    expect(await dueFor(ctxFor(db, '2026-11-07', 10 * 60), [billsKind])).toEqual([]);
  });

  it('reminds about a goal a week out', async () => {
    const db = setup([]);
    const g: Goal = {
      id: 'goa', user_id: USER, deleted_at: null, name: 'Goa trip', emoji: null, color: 'mint', target: 1_000_000, currency: 'INR', target_date: '2026-11-14',
      account_id: null, starting_amount: 600_000, completed_at: null, celebrated_at: null, archived: false, position: 0, note: null,
    };
    db.tables.goals = [{ ...g }];
    db.tables.goal_moves = [{ id: 'm', user_id: USER, goal_id: 'goa', amount: 60_000, deleted_at: null }];
    const [n] = await dueFor(ctxFor(db, '2026-11-07', 9 * 60), [goalsKind]);
    expect(n).toMatchObject({ key: 'goal:goa:2026-11-14', title: 'Goa trip: ₹3,400 to go' });
  });

  it('reminds about an IOU due today while it is still owed', async () => {
    const db = setup([]);
    db.tables.people = [{ id: 'rahul', user_id: USER, name: 'Rahul' }];
    db.tables.settlements = [
      { id: 's1', user_id: USER, deleted_at: null, kind: 'lend', from_person_id: null, to_person_id: 'rahul', amount: 50_000, currency: 'INR', due_on: '2026-11-07', occurred_at: '2026-11-01T10:00:00Z' },
    ];
    db.tables.shares = [];
    const [n] = await dueFor(ctxFor(db, '2026-11-07', 9 * 60), [iouKind]);
    expect(n).toMatchObject({ key: 'iou:s1:2026-11-07', body: 'Rahul owes you ₹500.' });
    // Paid back: a settlement from Rahul to the owner closes it.
    db.tables.settlements.push({ id: 's2', user_id: USER, deleted_at: null, kind: 'settle', from_person_id: 'rahul', to_person_id: null, amount: 50_000, currency: 'INR', due_on: null, occurred_at: '2026-11-05T10:00:00Z' });
    expect(await dueFor(ctxFor(db, '2026-11-07', 9 * 60), [iouKind])).toEqual([]);
  });

  it('keeps going when one kind fails', async () => {
    const db = setup([rule({ id: 'rent', name: 'PG rent', kind: 'bill', auto_post: false, remind_days: 2 })]);
    const broken = async () => {
      throw new Error('boom');
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await dueFor(ctxFor(db, '2026-11-07', 9 * 60), [broken, billsKind])).map((n) => n.key)).toEqual(['bill:rent:2026-11-09']);
    spy.mockRestore();
  });
});

describe('markPaid on a foreign-currency rule', () => {
  const profile: Profile = {
    id: 'u', display_name: null, timezone: 'Asia/Kolkata', base_currency: 'INR', number_format: 'indian', month_start_day: 1, week_start: 1,
    upi_id: null, upi_name: null, settings: {}, onboarded_at: '2026-01-01T00:00:00Z',
  };
  const at = { occurredAt: '2026-11-09T05:00:00.000Z' };
  const seed = (r: Recurring) => {
    markSending(null);
    useDB.setState({ userId: 'u', profile, rows: { ...emptyRows(), recurrings: { [r.id]: r } }, outbox: [] });
  };
  const posted = () => Object.values(useDB.getState().rows.transactions);

  it('books $10 at the cached rate, not 1:1 (not ₹10.00), and sends it to review', () => {
    mergeFxRows([{ day: '2026-11-08', base: 'USD', quote: 'INR', rate: 84.25 }]);
    const r = rule({ id: 'usd-sub', currency: 'USD', amount: 1000 });
    seed(r);
    expect(markPaid(r, '2026-11-09', at).created).toBe(true);
    expect(posted()).toHaveLength(1);
    expect(posted()[0]).toMatchObject({ currency: 'USD', amount: 1000, fx_rate: 84.25, amount_base: 84_250, needs_review: true });
  });

  it('falls back to the offline reference rate when no cached rate exists', () => {
    const r = rule({ id: 'eur-sub', currency: 'EUR', amount: 1000 });
    seed(r);
    markPaid(r, '2026-11-09', at);
    expect(posted()[0].fx_rate).toBe(91.2);
    expect(posted()[0].amount_base).toBe(91_200);
  });

  it('refuses with a clear error and writes nothing when there is no rate at all', () => {
    const r = rule({ id: 'zar-sub', currency: 'ZAR', amount: 1000 });
    seed(r);
    expect(() => markPaid(r, '2026-11-09', at)).toThrow(MissingFxRateError);
    expect(() => markPaid(r, '2026-11-09', at)).toThrow(/No exchange rate from ZAR to INR/);
    expect(posted()).toHaveLength(0);
    expect(useDB.getState().rows.recurrings['zar-sub'].next_due).toBe('2026-11-09'); // not advanced
  });

  it('a base-currency rule still needs no rate', () => {
    const r = rule({ id: 'inr-sub' });
    seed(r);
    markPaid(r, '2026-11-09', at);
    expect(posted()[0]).toMatchObject({ currency: 'INR', fx_rate: 1, amount_base: 11_900, needs_review: false });
  });
});
