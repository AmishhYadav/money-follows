import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, Profile } from '@core/types.ts';
import { emptyRows, useDB } from '@/data/store';

// ─── a tiny supabase stand-in that records calls and can fail on demand ─────
const calls = vi.hoisted(() => ({ log: [] as string[], failInsert: false, failDelete: false }));
vi.mock('@/data/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      let op = 'select';
      const self = () => q;
      Object.assign(q, {
        insert: () => { op = 'insert'; return q; },
        delete: () => { op = 'delete'; return q; },
        select: self,
        eq: self,
        neq: self,
        single: async () => { calls.log.push(`${table}:${op}`); return calls.failInsert ? { data: null, error: new Error('insert failed') } : { data: { id: 'new-token' }, error: null }; },
        then: (resolve: (v: unknown) => unknown) => { calls.log.push(`${table}:${op}`); return resolve({ error: calls.failDelete ? new Error('delete failed') : null }); },
      });
      return q;
    },
  },
}));

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const keys = await import('@/features/capture/keys');

const USER = 'keys-user';
const PROFILE = {
  id: USER, display_name: null, timezone: 'Asia/Kolkata', base_currency: 'INR', number_format: 'indian', month_start_day: 1,
  week_start: 1, upi_id: null, upi_name: null, settings: {}, onboarded_at: null,
} as Profile;
const ACCOUNT = {
  id: 'a1', user_id: USER, name: 'HDFC Bank', type: 'bank', currency: 'INR', institution: 'HDFC', last4: '4821', deleted_at: null,
  archived: false, opening_balance: 0, opening_date: '2026-01-01', credit_limit: null, statement_day: null, due_day: null,
  color: 'blue', icon: 'bank', default_mode_id: null, include_in_net_worth: true, position: 0, note: null,
} as Account;

beforeEach(() => {
  store.clear();
  calls.log.length = 0;
  calls.failInsert = false;
  calls.failDelete = false;
  const rows = emptyRows();
  rows.accounts = { a1: ACCOUNT };
  useDB.setState({ userId: USER, profile: PROFILE, rows, outbox: [] });
});

describe('shortcut key rotation', () => {
  it('inserts the new hash before deleting the old ones', async () => {
    await keys.generateShortcutKey();
    expect(calls.log).toEqual(['access_tokens:insert', 'access_tokens:delete']);
    expect(keys.readStoredShortcutKey()?.key.startsWith('mfs_')).toBe(true);
  });

  it('a failed insert leaves the old key stored and deletes nothing', async () => {
    const first = await keys.generateShortcutKey();
    calls.log.length = 0;
    calls.failInsert = true;
    await expect(keys.generateShortcutKey()).rejects.toThrow('insert failed');
    expect(calls.log).toEqual(['access_tokens:insert']);
    expect(keys.readStoredShortcutKey()?.key).toBe(first.key);
  });

  it('clearShortcutKey removes the key from this device', async () => {
    await keys.generateShortcutKey();
    keys.clearShortcutKey();
    expect(store.has('mf:shortcut')).toBe(false);
    expect(keys.readStoredShortcutKey()).toBeNull();
  });
});

describe('local capture duplicates', () => {
  const txns = () => Object.values(useDB.getState().rows.transactions).filter((t) => !t.deleted_at);

  it('keeps two "20 chai" purchases apart in time, but treats an immediate repeat as a retry', () => {
    const first = keys.captureQuickText('20 chai cash');
    expect(first.status).toBe('created');
    const again = keys.captureQuickText('20 chai cash');
    expect(again.status).toBe('duplicate');
    expect(txns()).toHaveLength(1);

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + keys.TEXT_RETRY_WINDOW_MS + 1000);
    const later = keys.captureQuickText('20 chai cash');
    vi.useRealTimers();
    expect(later.status).toBe('created');
    expect(txns()).toHaveLength(2);
    expect(new Set(txns().map((t) => t.dedupe_key)).size).toBe(2);
  });

  it('reports unreadable text as unreadable, not as a duplicate', () => {
    expect(keys.captureQuickText('hello there').status).toBe('unreadable');
    expect(keys.captureQuickTextToInbox('hello there')).toBeNull();
  });

  it('SMS: the same reference with opposite directions are both kept; a replay is a duplicate', () => {
    const debit = 'Rs.500.00 debited from A/c XX4821 on 07-11-26 to VPA rohan@okhdfc (UPI Ref No 431234567890).';
    const credit = 'Rs.500.00 credited to A/c XX1234 on 07-11-26 from VPA amish@okhdfc (UPI Ref No 431234567890).';
    expect(keys.captureSms(debit).status).toBe('created');
    expect(keys.captureSms(credit).status).toBe('created');
    expect(txns().map((t) => t.dedupe_key).sort()).toEqual(['upi:431234567890:cr', 'upi:431234567890:dr']);
    expect(keys.captureSms(debit).status).toBe('duplicate');
    expect(txns()).toHaveLength(2);
  });

  it('SMS: two different purchases of the same amount on one day are not merged', () => {
    const a = 'Rs.60.00 debited from A/c XX4821 on 07-11-26 to VPA metro@okhdfc (UPI Ref No 431111111111).';
    const b = 'Rs.60.00 debited from A/c XX4821 on 07-11-26 to VPA metro@okhdfc (UPI Ref No 432222222222).';
    expect(keys.captureSms(a).status).toBe('created');
    expect(keys.captureSms(b).status).toBe('created');
  });

  it('SMS: a credit onto a credit card becomes a transfer into the card, not income', () => {
    useDB.setState((s) => ({
      rows: { ...s.rows, accounts: { a1: { ...ACCOUNT, id: 'card', name: 'HDFC Credit Card', type: 'credit_card', last4: '4821' } as Account } },
    }));
    const out = keys.captureSms('Payment of Rs.5,000.00 received on your HDFC Bank Credit Card ending 4821 on 07-11-2026. Thank you.');
    expect(out.status).toBe('created');
    if (out.status !== 'created') return;
    expect(out.txn.kind).toBe('transfer');
    expect(out.txn.account_id).toBeNull();
    expect(out.txn.to_account_id).toBe('card');
    expect(out.txn.needs_review).toBe(true);
  });
});
