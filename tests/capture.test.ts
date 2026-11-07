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

  constructor(private db: FakeAdmin, private tableName: string) {}

  select(_columns = '*'): this { return this; }
  insert(payload: Row | Row[]): this { this.action = 'insert'; this.payload = Array.isArray(payload) ? payload : [payload]; return this; }
  update(payload: Row): this { this.action = 'update'; this.payload = [payload]; return this; }
  delete(): this { this.action = 'delete'; return this; }
  eq(column: string, value: unknown): this { this.filters.push((row) => row[column] === value); return this; }
  is(column: string, value: unknown): this { this.filters.push((row) => (row[column] ?? null) === value); return this; }
  gte(column: string, value: string): this { this.filters.push((row) => String(row[column] ?? '') >= value); return this; }
  lt(column: string, value: string): this { this.filters.push((row) => String(row[column] ?? '') < value); return this; }
  maybeSingle(): this { this.singleMode = 'maybe'; return this; }
  single(): this { this.singleMode = 'single'; return this; }

  private execute(): Result {
    const rows = this.db.table(this.tableName);
    const matches = (row: Row) => this.filters.every((filter) => filter(row));
    if (this.action === 'insert') {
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
    const found = rows.filter(matches).map((row) => ({ ...row }));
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

  it('sends capture notices with the Vault-compatible VAPID key shape', async () => {
    const db = await makeAdmin();
    (db.table('profiles')[0].settings as { notify: { captures: boolean } }).notify.captures = true;
    db.tables.push_subscriptions = [{
      id: 'push-1', user_id: OWNER, endpoint: 'https://push.example.test/subscription', p256dh: 'public-key', auth: 'auth-secret',
    }];
    const vapid = { publicKey: 'test-public', privateJwk: {} };
    const sendPushFn = vi.fn(async () => ({ ok: true, status: 201, gone: false }));

    const response = await serveCapture(
      post('https://example.test/functions/v1/api/capture/text', { text: '250 chai' }),
      db,
      { now: NOW, vapid, sendPushFn },
    );

    expect(response.status).toBe(200);
    expect(sendPushFn).toHaveBeenCalledWith(
      { endpoint: 'https://push.example.test/subscription', p256dh: 'public-key', auth: 'auth-secret' },
      expect.objectContaining({ url: '/inbox', tag: 'mf-capture' }),
      vapid,
      'mailto:hello@moneyfollows.app',
    );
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
});
