import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../supabase/functions/_shared/core/dedupe.ts';

vi.mock('../supabase/functions/_shared/server.ts', () => ({
  json(data: unknown, init: ResponseInit = {}) {
    return new Response(JSON.stringify(data), {
      ...init,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', ...(init.headers ?? {}) },
    });
  },
  preflight(req: Request) {
    return req.method === 'OPTIONS' ? new Response(null, { status: 204 }) : null;
  },
  adminClient() {
    throw new Error('Tests must inject a fake admin client');
  },
}));

import { serveCapture } from '../supabase/functions/api/capture.ts';
import { captureEndpointUrls } from '../src/features/capture/keys';

type Row = Record<string, unknown>;
type Result = { data: Row | Row[] | null; error: { message?: string; code?: string } | null };

class FakeQuery implements PromiseLike<Result> {
  private filters: Array<(row: Row) => boolean> = [];
  private action: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private payload: Row[] = [];
  private singleMode: 'single' | 'maybe' | null = null;
  private orderBy: { column: string; ascending: boolean } | null = null;
  private limitTo: number | null = null;

  constructor(private db: FakeAdmin, private tableName: string) {}

  select(_columns = '*'): this { return this; }
  insert(payload: Row | Row[]): this { this.action = 'insert'; this.payload = Array.isArray(payload) ? payload : [payload]; return this; }
  update(payload: Row): this { this.action = 'update'; this.payload = [payload]; return this; }
  delete(): this { this.action = 'delete'; return this; }
  eq(column: string, value: unknown): this { this.filters.push((row) => row[column] === value); return this; }
  is(column: string, value: unknown): this { this.filters.push((row) => (row[column] ?? null) === value); return this; }
  gte(column: string, value: string): this { this.filters.push((row) => String(row[column] ?? '') >= value); return this; }
  lte(column: string, value: string): this { this.filters.push((row) => String(row[column] ?? '') <= value); return this; }
  order(column: string, opts: { ascending?: boolean } = {}): this { this.orderBy = { column, ascending: opts.ascending !== false }; return this; }
  limit(n: number): this { this.limitTo = n; return this; }
  lt(column: string, value: string): this { this.filters.push((row) => String(row[column] ?? '') < value); return this; }
  maybeSingle(): this { this.singleMode = 'maybe'; return this; }
  single(): this { this.singleMode = 'single'; return this; }

  private execute(): Result {
    const rows = this.db.table(this.tableName);
    const matches = (row: Row) => this.filters.every((filter) => filter(row));
    if (this.action === 'insert') {
      if (this.db.failInsertOn.includes(this.tableName)) {
        return { data: null, error: { code: 'XX000', message: 'secret relation "transactions" violates something internal' } };
      }
      const inserted = this.payload.map((row) => ({ id: row.id ?? crypto.randomUUID(), deleted_at: null, ...row }));
      rows.push(...inserted);
      return { data: this.singleMode ? inserted[0] ?? null : inserted, error: null };
    }
    if (this.action === 'update') {
      const updated = rows.filter(matches);
      for (const row of updated) Object.assign(row, this.payload[0]);
      return { data: this.singleMode ? updated[0] ?? null : updated, error: null };
    }
    if (this.action === 'delete') {
      this.db.tables[this.tableName] = rows.filter((row) => !matches(row));
      return { data: null, error: null };
    }
    let found = rows.filter(matches).map((row) => ({ ...row }));
    if (this.orderBy) {
      const { column, ascending } = this.orderBy;
      found = found.sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (ascending ? 1 : -1));
    }
    if (this.limitTo !== null) found = found.slice(0, this.limitTo);
    if (this.singleMode === 'maybe') return { data: found[0] ?? null, error: null };
    if (this.singleMode === 'single') return { data: found[0] ?? null, error: found.length ? null : { message: 'Row not found' } };
    return { data: found, error: null };
  }

  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

class FakeAdmin {
  tables: Record<string, Row[]> = {};
  failInsertOn: string[] = [];
  table(name: string): Row[] { return (this.tables[name] ??= []); }
  from(name: string): FakeQuery { return new FakeQuery(this, name); }
}

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const KEY = 'mfs_testShortcutKeyForCapture_1234567890';
const NOW = new Date('2026-11-07T02:00:00.000Z');

async function makeAdmin() {
  const db = new FakeAdmin();
  db.tables.access_tokens = [{
    id: 'token-1', user_id: OWNER, kind: 'shortcut', token_hash: sha256Hex(KEY), last_used_at: null,
  }];
  db.tables.profiles = [{
    id: OWNER, display_name: 'Owner', timezone: 'Asia/Kolkata', base_currency: 'INR',
    month_start_day: 1, settings: { notify: { captures: false } },
  }];
  db.tables.accounts = [];
  db.tables.categories = [];
  db.tables.payment_modes = [];
  db.tables.payees = [];
  db.tables.rules = [];
  db.tables.transactions = [{
    id: 'other-user-txn', user_id: OTHER, deleted_at: null, dedupe_key: 'not-the-same',
  }];
  db.tables.transaction_lines = [];
  db.tables.budgets = [];
  db.tables.budget_overrides = [];
  db.tables.push_subscriptions = [];
  return db;
}

function post(url: string, body: unknown, key: string | null = KEY) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('capture handler', () => {
  it('generates endpoints without placing the shortcut secret in the URL', () => {
    const urls = captureEndpointUrls();
    expect(urls.textUrl).not.toContain('key=');
    expect(urls.smsUrl).not.toContain('key=');
    expect(urls.summaryUrl).not.toContain('key=');
  });

  it('accepts a bearer key on Supabase deployment paths and dedupes per owner', async () => {
    const db = await makeAdmin();
    const url = 'https://example.test/functions/v1/api/capture/text';
    const request = () => post(url, { text: '250 chai' });

    const first = await serveCapture(request(), db, { now: NOW });
    const firstBody = await first.json();
    expect(first.status).toBe(200);
    expect(firstBody.ok).toBe(true);
    expect(firstBody.duplicate).toBe(false);

    const second = await serveCapture(request(), db, { now: NOW });
    const secondBody = await second.json();
    expect(second.status).toBe(200);
    expect(secondBody.duplicate).toBe(true);

    const ownerRows = db.table('transactions').filter((row) => row.user_id === OWNER);
    expect(ownerRows).toHaveLength(1);
    expect(ownerRows[0].payee).toBe('Chai');
    expect(db.table('transactions').find((row) => row.id === 'other-user-txn')?.user_id).toBe(OTHER);
    expect(db.table('access_tokens')[0].last_used_at).toBeTruthy();
  });

  it('sends no push itself: the tick sends exactly one capture notice', async () => {
    const db = await makeAdmin();
    (db.table('profiles')[0].settings as { notify: { captures: boolean } }).notify.captures = true;
    db.tables.push_subscriptions = [{
      id: 'push-1', user_id: OWNER, endpoint: 'https://push.example.test/subscription', p256dh: 'public-key', auth: 'auth-secret',
    }];
    const reads: string[] = [];
    const realFrom = db.from.bind(db);
    db.from = (name: string) => { reads.push(name); return realFrom(name); };

    const response = await serveCapture(
      post('https://example.test/functions/v1/api/capture/text', { text: '250 chai' }),
      db,
      { now: NOW },
    );
    expect(response.status).toBe(200);
    expect(reads).not.toContain('push_subscriptions');
  });

  it('rejects keys in query strings and skips promotional or OTP SMS without inserting', async () => {
    const db = await makeAdmin();
    const queryKeyRequest = post(`https://example.test/functions/v1/api/capture/text?key=${KEY}`, { text: '250 chai' }, null);
    const denied = await serveCapture(queryKeyRequest, db, { now: NOW });
    expect(denied.status).toBe(401);

    const sms = await serveCapture(
      post('https://example.test/functions/v1/api/capture/sms', { sms: '482910 is your OTP for transaction of Rs. 2,400.00 on HDFC Bank Card ending 4821 at SWIGGY. Do not share this OTP.' }),
      db,
      { now: NOW },
    );
    expect(sms.status).toBe(200);
    expect((await sms.json()).skipped).toBe(true);
    expect(db.table('transactions').filter((row) => row.user_id === OWNER)).toHaveLength(0);
  });

  it('correctly values captured transactions when the target account uses a foreign currency', async () => {
    const db = await makeAdmin();
    db.tables.accounts = [{
      id: 'acc-usd',
      user_id: OWNER,
      name: 'Chase Checking',
      type: 'bank',
      currency: 'USD',
      institution: 'Chase',
      last4: '9999',
      deleted_at: null,
      archived: false,
    }];
    const res = await serveCapture(
      post('https://example.test/functions/v1/api/capture/text', { text: '50 coffee chase' }),
      db,
      { now: NOW },
    );
    expect(res.status).toBe(200);
    const txn = db.table('transactions').find((r) => r.user_id === OWNER && r.account_id === 'acc-usd');
    expect(txn).toBeDefined();
    expect(txn?.currency).toBe('USD');
    expect(txn?.amount).toBe(5000);
    expect(txn?.fx_rate).toBe(84.1);
    expect(txn?.amount_base).toBe(420500);
  });

  it('correctly calculates to_amount for cross-currency transfers captured via text', async () => {
    const db = await makeAdmin();
    db.tables.accounts = [
      {
        id: 'acc-usd',
        user_id: OWNER,
        name: 'US Checking',
        type: 'bank',
        currency: 'USD',
        institution: 'Chase',
        last4: '1111',
        deleted_at: null,
        archived: false,
      },
      {
        id: 'acc-inr',
        user_id: OWNER,
        name: 'HDFC Savings',
        type: 'bank',
        currency: 'INR',
        institution: 'HDFC',
        last4: '2222',
        deleted_at: null,
        archived: false,
      },
    ];
    const res = await serveCapture(
      post('https://example.test/functions/v1/api/capture/text', { text: 'transfer 10 from chase to hdfc' }),
      db,
      { now: NOW },
    );
    expect(res.status).toBe(200);
    const txn = db.table('transactions').find((r) => r.user_id === OWNER && r.kind === 'transfer');
    expect(txn).toBeDefined();
    expect(txn?.account_id).toBe('acc-usd');
    expect(txn?.to_account_id).toBe('acc-inr');
    expect(txn?.amount).toBe(1000); // $10.00 in cents
    expect(txn?.to_amount).toBe(84100); // 1000 * 84.1 = 84100 paise (₹841.00)
  });

  const CAPTURE_TEXT = 'https://example.test/functions/v1/api/capture/text';
  const CAPTURE_SMS = 'https://example.test/functions/v1/api/capture/sms';
  const ownerTxns = (db: FakeAdmin) => db.table('transactions').filter((r) => r.user_id === OWNER);

  it('authenticates before reading the body, and no longer accepts a key inside it', async () => {
    const db = await makeAdmin();
    const req = new Request(CAPTURE_TEXT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '250 chai', key: KEY }),
    });
    const res = await serveCapture(req, db, { now: NOW });
    expect(res.status).toBe(401);
    expect(req.bodyUsed).toBe(false);
    expect(ownerTxns(db)).toHaveLength(0);
  });

  it('refuses oversized bodies with 413 and stores nothing', async () => {
    const db = await makeAdmin();
    const res = await serveCapture(post(CAPTURE_TEXT, { text: '250 chai', pad: 'x'.repeat(17 * 1024) }), db, { now: NOW });
    expect(res.status).toBe(413);
    expect(ownerTxns(db)).toHaveLength(0);
  });

  it('does not take SMS or quick text from the query string', async () => {
    const db = await makeAdmin();
    const sms = await serveCapture(post(`${CAPTURE_SMS}?sms=${encodeURIComponent('Rs.500.00 debited from A/c XX4821 to VPA a@okhdfc (UPI Ref No 431234567890)')}`, {}), db, { now: NOW });
    expect(sms.status).toBe(400);
    const text = await serveCapture(post(`${CAPTURE_TEXT}?text=250%20chai`, {}), db, { now: NOW });
    expect(text.status).toBe(400);
    expect(ownerTxns(db)).toHaveLength(0);
  });

  it('truncates payee to 80 and note to 500 characters instead of failing', async () => {
    const db = await makeAdmin();
    const res = await serveCapture(post(CAPTURE_TEXT, { text: `250 ${'x'.repeat(200)}`, note: 'n'.repeat(900) }), db, { now: NOW });
    expect(res.status).toBe(200);
    const row = ownerTxns(db)[0];
    expect((row.payee as string).length).toBeLessThanOrEqual(80);
    expect((row.note as string).length).toBe(500);
  });

  it('rejects absurd amounts with a plain sentence', async () => {
    const db = await makeAdmin();
    const res = await serveCapture(post(CAPTURE_TEXT, { text: '10000000000 chai' }), db, { now: NOW });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/too large/);
    expect(ownerTxns(db)).toHaveLength(0);
  });

  it('never returns the raw database message', async () => {
    const db = await makeAdmin();
    db.failInsertOn = ['transactions'];
    const res = await serveCapture(post(CAPTURE_TEXT, { text: '250 chai' }), db, { now: NOW });
    expect(res.status).toBe(500);
    const body = JSON.stringify(await res.json());
    expect(body).not.toContain('secret relation');
    expect(body).toContain('Try again');
  });

  it('keeps two identical purchases far apart, treats the same text within two minutes as a retry, and says so', async () => {
    const db = await makeAdmin();
    const first = await (await serveCapture(post(CAPTURE_TEXT, { text: '20 chai cash' }), db, { now: NOW })).json();
    expect(first.sentence).toMatch(/^Logged /);

    const retry = await (await serveCapture(post(CAPTURE_TEXT, { text: '20 chai cash' }), db, { now: new Date(NOW.getTime() + 30_000) })).json();
    expect(retry.duplicate).toBe(true);
    expect(retry.sentence).toMatch(/^Already logged /);
    expect(ownerTxns(db)).toHaveLength(1);

    const second = await (await serveCapture(post(CAPTURE_TEXT, { text: '20 chai cash' }), db, { now: new Date(NOW.getTime() + 10 * 60_000) })).json();
    expect(second.duplicate).toBe(false);
    expect(second.sentence).toMatch(/^Logged /);
    expect(ownerTxns(db)).toHaveLength(2);
  });

  it('honours a client dedupe_key even for identical text', async () => {
    const db = await makeAdmin();
    const send = (at: number) => serveCapture(post(CAPTURE_TEXT, { text: '20 chai', dedupe_key: 'shortcut-run-1' }), db, { now: new Date(NOW.getTime() + at) });
    await send(0);
    const again = await (await send(60 * 60_000)).json();
    expect(again.duplicate).toBe(true);
    expect(ownerTxns(db)).toHaveLength(1);
  });

  const DEBIT = 'Rs.500.00 debited from A/c XX4821 on 07-11-26 to VPA rohan@okhdfc (UPI Ref No 431234567890).';
  const CREDIT = 'Rs.500.00 credited to A/c XX1234 on 07-11-26 from VPA amish@okhdfc (UPI Ref No 431234567890).';

  it('keeps both sides of an own-account transfer that share one UPI reference, and still dedupes a replay', async () => {
    const db = await makeAdmin();
    await serveCapture(post(CAPTURE_SMS, { sms: DEBIT }), db, { now: NOW });
    await serveCapture(post(CAPTURE_SMS, { sms: CREDIT }), db, { now: NOW });
    const rows = ownerTxns(db);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.dedupe_key).sort()).toEqual(['upi:431234567890:cr', 'upi:431234567890:dr']);
    expect(rows.map((r) => r.kind).sort()).toEqual(['expense', 'income']);

    const replay = await (await serveCapture(post(CAPTURE_SMS, { sms: DEBIT }), db, { now: NOW })).json();
    expect(replay.duplicate).toBe(true);
    expect(replay.sentence).toMatch(/^Already captured/);
    expect(ownerTxns(db)).toHaveLength(2);
  });

  it('books a credit-card payment received as a transfer into the card, not income', async () => {
    const db = await makeAdmin();
    db.tables.accounts = [{
      id: 'acc-card', user_id: OWNER, name: 'HDFC Credit Card', type: 'credit_card', currency: 'INR',
      institution: 'HDFC', last4: '4821', deleted_at: null, archived: false,
    }];
    await serveCapture(post(CAPTURE_SMS, {
      sms: 'Payment of Rs.5,000.00 received on your HDFC Bank Credit Card ending 4821 on 07-11-2026. Thank you.',
    }), db, { now: NOW });
    const row = ownerTxns(db)[0];
    expect(row).toBeDefined();
    expect(row.kind).toBe('transfer');
    expect(row.account_id).toBeNull();
    expect(row.to_account_id).toBe('acc-card');
    expect(row.needs_review).toBe(true);
    expect(String(row.note)).toContain('pick the account');
  });

  describe('foreign currency rates', () => {
    const usd = (id = 'acc-usd') => ({
      id, user_id: OWNER, name: 'Chase Checking', type: 'bank', currency: 'USD', institution: 'Chase', last4: '9999', deleted_at: null, archived: false,
    });

    it('prefers the latest stored rate on or before the capture date over the built-in table', async () => {
      const db = await makeAdmin();
      db.tables.accounts = [usd()];
      db.tables.fx_rates = [
        { day: '2026-11-01', base: 'USD', quote: 'INR', rate: 80 },
        { day: '2026-11-06', base: 'USD', quote: 'INR', rate: 85.5 },
        { day: '2026-11-20', base: 'USD', quote: 'INR', rate: 99 },
      ];
      await serveCapture(post(CAPTURE_TEXT, { text: '10 coffee chase' }), db, { now: NOW });
      const row = ownerTxns(db)[0];
      expect(row.fx_rate).toBe(85.5);
      expect(row.amount_base).toBe(85500);
      expect((row.meta as Record<string, unknown>).fx_missing).toBeUndefined();
    });

    it('inverts the opposite pair when only that one is stored', async () => {
      const db = await makeAdmin();
      db.tables.accounts = [usd()];
      db.tables.fx_rates = [{ day: '2026-11-06', base: 'INR', quote: 'USD', rate: 0.0125 }];
      await serveCapture(post(CAPTURE_TEXT, { text: '10 coffee chase' }), db, { now: NOW });
      expect(ownerTxns(db)[0].fx_rate).toBe(80);
    });

    it('flags fx_missing and keeps rate 1 when no rate is known anywhere', async () => {
      const db = await makeAdmin();
      db.tables.accounts = [{ ...usd('acc-xyz'), currency: 'XYZ', name: 'Odd Bank', institution: 'Odd' }];
      await serveCapture(post(CAPTURE_TEXT, { text: '10 coffee odd' }), db, { now: NOW });
      const row = ownerTxns(db)[0];
      expect(row.fx_rate).toBe(1);
      expect((row.meta as Record<string, unknown>).fx_missing).toBe(true);
      expect(row.needs_review).toBe(true);
    });
  });
});
