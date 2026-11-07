import { beforeEach, describe, expect, it } from 'vitest';

import { serveShare, type ShareDb } from '../supabase/functions/api/shareserve.ts';
import { shareTokenFromBytes } from '@core/sharepage.ts';

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** A PostgREST stand-in: select with eq / is / in filters, maybeSingle, and update().eq(). Logs every query. */
function fakeDb(tables: Tables) {
  const log: Array<{ table: string; filters: Array<[string, string, unknown]>; select?: string }> = [];
  const from = (table: string) => {
    const filters: Array<[string, string, unknown]> = [];
    let columns: string | undefined;
    let patch: Row | null = null;
    const matches = (r: Row) =>
      filters.every(([op, col, val]) => (op === 'eq' ? r[col] === val : op === 'is' ? (r[col] ?? null) === val : (val as unknown[]).includes(r[col])));
    const run = () => {
      log.push({ table, filters: [...filters], select: columns });
      const rows = (tables[table] ?? []).filter(matches);
      if (patch) {
        rows.forEach((r) => Object.assign(r, patch));
        return { data: null, error: null };
      }
      const pick = columns && columns !== '*' ? columns.split(',').map((c) => c.trim()) : null;
      return { data: rows.map((r) => (pick ? Object.fromEntries(pick.map((c) => [c, r[c]])) : { ...r })), error: null };
    };
    const q = {
      select: (c: string) => ((columns = c), q),
      update: (p: Row) => ((patch = p), q),
      eq: (col: string, v: unknown) => (filters.push(['eq', col, v]), q),
      is: (col: string, v: unknown) => (filters.push(['is', col, v]), q),
      in: (col: string, v: unknown[]) => (filters.push(['in', col, v]), q),
      maybeSingle: () => {
        const { data } = run();
        return Promise.resolve({ data: data?.[0] ?? null, error: null });
      },
      then: (ok: (v: ReturnType<typeof run>) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
    };
    return q;
  };
  return { admin: { from } as ShareDb, log };
}

const NOW = new Date('2026-11-07T10:00:00Z');
const U = 'owner-1';
const OTHER = 'someone-else';
const TOKEN_PERSON = shareTokenFromBytes(new Uint8Array(16).fill(7));
const TOKEN_GROUP = shareTokenFromBytes(new Uint8Array(16).fill(9));

function world(): Tables {
  const base = { deleted_at: null };
  const txn = (id: string, user_id: string, over: Row = {}): Row => ({
    id, user_id, kind: 'expense', amount: 90000, amount_base: 90000, my_share: 30000, paid_by_person_id: null, group_id: null, occurred_at: '2026-11-03T14:00:00Z',
    payee: 'Dinner', note: null, category_id: 'cat-secret', account_id: 'acct-secret', deleted_at: null, ...over,
  });
  const share = (transaction_id: string, person_id: string | null, amount: number, user_id = U): Row => ({ transaction_id, person_id, amount, user_id, deleted_at: null });
  return {
    profiles: [{ id: U, display_name: 'Amish', upi_id: 'amish@okhdfcbank', upi_name: 'Amish Yadav', base_currency: 'INR', timezone: 'Asia/Kolkata' }],
    share_links: [
      { id: 'l1', user_id: U, kind: 'person', person_id: 'rahul', group_id: null, token: TOKEN_PERSON, expires_at: '2026-12-07T10:00:00Z', view_count: 2, last_viewed_at: null, ...base },
      { id: 'l2', user_id: U, kind: 'group', person_id: null, group_id: 'goa', token: TOKEN_GROUP, expires_at: null, view_count: 0, last_viewed_at: null, ...base },
      { id: 'l3', user_id: U, kind: 'person', person_id: 'asha', group_id: null, token: shareTokenFromBytes(new Uint8Array(16).fill(1)), expires_at: '2026-11-01T00:00:00Z', view_count: 0, last_viewed_at: null, ...base },
      { id: 'l4', user_id: U, kind: 'person', person_id: 'asha', group_id: null, token: shareTokenFromBytes(new Uint8Array(16).fill(2)), expires_at: null, view_count: 0, last_viewed_at: null, deleted_at: '2026-11-02T00:00:00Z' },
    ],
    people: [
      { id: 'rahul', user_id: U, name: 'Rahul', emoji: null, color: 'blue', upi_id: 'rahul@ybl', phone: '+91 90000 11001', note: 'private note', ...base },
      { id: 'asha', user_id: U, name: 'Asha', emoji: null, color: 'pink', ...base },
      { id: 'kabir', user_id: U, name: 'Kabir', emoji: null, color: 'orange', ...base },
    ],
    groups: [{ id: 'goa', user_id: U, name: 'Goa trip', emoji: '🏖️', color: 'teal', ...base }],
    group_members: [
      { group_id: 'goa', person_id: 'rahul', user_id: U, ...base },
      { group_id: 'goa', person_id: 'asha', user_id: U, ...base },
    ],
    transactions: [
      txn('d1', U),
      txn('d2', U, { amount: 60000, amount_base: 60000, my_share: 20000, payee: 'Cab', occurred_at: '2026-11-04T14:00:00Z' }),
      txn('gone', U, { deleted_at: '2026-11-05T00:00:00Z' }),
      txn('kabir-only', U, { payee: 'Kabir only' }),
      txn('trip', U, { group_id: 'goa', payee: 'Baga stay', amount: 90000, amount_base: 90000, my_share: 30000 }),
      // Another account that happens to reuse the same person id must never show up.
      txn('foreign', OTHER, { payee: 'Not yours' }),
    ],
    shares: [
      share('d1', null, 30000), share('d1', 'rahul', 30000), share('d1', 'asha', 30000),
      share('d2', 'asha', 20000),
      share('gone', 'rahul', 99999),
      share('kabir-only', 'kabir', 30000),
      share('trip', null, 30000), share('trip', 'rahul', 30000), share('trip', 'asha', 30000),
      share('foreign', 'rahul', 77777, OTHER),
    ],
    settlements: [
      { id: 's1', user_id: U, kind: 'settle', from_person_id: 'rahul', to_person_id: null, amount: 10000, occurred_at: '2026-11-05T10:00:00Z', note: null, group_id: null, due_on: null, account_id: 'acct-secret', ...base },
      { id: 's2', user_id: OTHER, kind: 'lend', from_person_id: null, to_person_id: 'rahul', amount: 55555, occurred_at: '2026-11-05T10:00:00Z', note: 'foreign', group_id: null, due_on: null, ...base },
    ],
  };
}

const get = (db: ReturnType<typeof fakeDb>, token: string, extra = '') =>
  serveShare(new Request(`https://x.supabase.co/functions/v1/api/share/${token}${extra}`), db.admin, NOW);

let db: ReturnType<typeof fakeDb>;
let tables: Tables;
beforeEach(() => {
  tables = world();
  db = fakeDb(tables);
});

describe('GET /share/<token>', () => {
  it('returns a person\'s balance and open items, cached for a minute, and counts the view', async () => {
    const res = await get(db, TOKEN_PERSON);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
    const page = await res.json();
    // Dinner 30,000 + trip 30,000, less the 10,000 Rahul paid back.
    expect(page).toMatchObject({ kind: 'person', title: 'Rahul', balance: 50000, currency: 'INR', owner: { name: 'Amish', upi_id: 'amish@okhdfcbank' } });
    expect(page.items.map((i: { label: string; amount: number }) => [i.label, i.amount])).toEqual([['Baga stay', 30000], ['Dinner', 20000]]);
    const link = tables.share_links[0];
    expect(link.view_count).toBe(3);
    expect(link.last_viewed_at).toBe(NOW.toISOString());
  });

  it('leaks nothing else: no other people, accounts, categories, notes, phone numbers or another account\'s rows', async () => {
    const text = await (await get(db, TOKEN_PERSON)).text();
    for (const secret of ['Asha', 'Kabir', 'cat-secret', 'acct-secret', 'private note', '+91', 'rahul@ybl', 'Not yours', 'foreign', 'user_id', OTHER, '"id"']) {
      expect(text).not.toContain(secret);
    }
  });

  it('scopes every query to the owner and to live rows, and asks only for the columns the page needs', async () => {
    await get(db, TOKEN_PERSON);
    const dataQueries = db.log.filter((q) => q.table !== 'share_links' && q.table !== 'profiles');
    expect(dataQueries.length).toBeGreaterThan(0);
    for (const q of dataQueries) {
      expect(q.filters).toContainEqual(['eq', 'user_id', U]);
      expect(q.filters).toContainEqual(['is', 'deleted_at', null]);
      expect(q.select).not.toBe('*');
    }
    const links = db.log.filter((q) => q.table === 'share_links' && q.select);
    expect(links[0].filters).toContainEqual(['is', 'deleted_at', null]);
  });

  it('a group link shows its members\' nets and the fewest payments, and only that group', async () => {
    const res = await get(db, TOKEN_GROUP);
    expect(res.status).toBe(200);
    const page = await res.json();
    expect(page).toMatchObject({ kind: 'group', title: 'Goa trip' });
    expect(page.members.map((m: { name: string }) => m.name)).toEqual(['Amish', 'Rahul', 'Asha']);
    expect(page.members.map((m: { net: number }) => m.net)).toEqual([60000, -30000, -30000]);
    expect(page.plan).toHaveLength(2);
    expect(page.expenses.map((e: { label: string }) => e.label)).toEqual(['Baga stay']);
    expect(await Promise.resolve(JSON.stringify(page))).not.toMatch(/Kabir|cat-secret|acct-secret/);
    expect(tables.share_links[1].view_count).toBe(1);
  });

  it.each([
    ['too short', 'abc'],
    ['bad characters', 'not a token not a token'],
    ['path tricks', '..%2F..%2Fetc'],
    ['well-formed but unknown', shareTokenFromBytes(new Uint8Array(16).fill(200))],
    ['expired', shareTokenFromBytes(new Uint8Array(16).fill(1))],
    ['revoked', shareTokenFromBytes(new Uint8Array(16).fill(2))],
  ])('404 for a %s token, without counting a view', async (_name, token) => {
    const before = tables.share_links.map((l) => l.view_count);
    const res = await get(db, token);
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect((await res.json()).error).toMatch(/not active/);
    expect(tables.share_links.map((l) => l.view_count)).toEqual(before);
  });

  it('404 when the person or group was deleted, or the path has extra parts', async () => {
    tables.people[0].deleted_at = '2026-11-06T00:00:00Z';
    expect((await get(db, TOKEN_PERSON)).status).toBe(404);
    tables.groups[0].deleted_at = '2026-11-06T00:00:00Z';
    expect((await get(db, TOKEN_GROUP)).status).toBe(404);
    expect((await get(db, TOKEN_PERSON, '/extra')).status).toBe(404);
  });

  it('only answers GET', async () => {
    const res = await serveShare(new Request(`https://x/functions/v1/api/share/${TOKEN_PERSON}`, { method: 'POST' }), db.admin, NOW);
    expect(res.status).toBe(405);
  });

  it('a link that has just expired stops working at the instant', async () => {
    tables.share_links[0].expires_at = NOW.toISOString();
    expect((await get(db, TOKEN_PERSON)).status).toBe(404);
  });
});
