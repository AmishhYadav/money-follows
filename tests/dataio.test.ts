import { beforeEach, describe, expect, it } from 'vitest';
import type { Account, Profile } from '@core/types.ts';
import { emptyRows, useDB, putAll, remove } from '@/data/store';
import {
  buildBackupEnvelope,
  commitBackupRestore,
  commitCsvImport,
  planBackupRestore,
  exportBackupJsonString,
  exportTransactionsCsv,
  prepareCsvImportPreview,
  validateBackupJson,
} from '@/features/dataio/data';

const USER_ID = 'test-user-dataio-123';
const PROFILE: Profile = {
  id: USER_ID,
  display_name: 'Test User',
  timezone: 'Asia/Kolkata',
  base_currency: 'INR',
  number_format: 'indian',
  month_start_day: 1,
  week_start: 1,
  upi_id: null,
  upi_name: null,
  settings: {},
  onboarded_at: '2026-01-01T00:00:00Z',
};

const USD_ACCOUNT: Account = {
  id: 'acc-usd-1',
  user_id: USER_ID,
  name: 'Chase Checking',
  type: 'bank',
  currency: 'USD',
  opening_balance: 50000,
  opening_date: '2026-01-01',
  credit_limit: null,
  statement_day: null,
  due_day: null,
  institution: 'Chase',
  last4: '1234',
  color: 'blue',
  icon: 'bank',
  default_mode_id: null,
  include_in_net_worth: true,
  archived: false,
  position: 0,
  note: null,
  deleted_at: null,
};

const INR_ACCOUNT: Account = {
  id: 'acc-inr-1',
  user_id: USER_ID,
  name: 'HDFC Bank',
  type: 'bank',
  currency: 'INR',
  opening_balance: 1000000,
  opening_date: '2026-01-01',
  credit_limit: null,
  statement_day: null,
  due_day: null,
  institution: 'HDFC',
  last4: '4321',
  color: 'indigo',
  icon: 'bank',
  default_mode_id: null,
  include_in_net_worth: true,
  archived: false,
  position: 1,
  note: null,
  deleted_at: null,
};

beforeEach(() => {
  const rows = emptyRows();
  rows.accounts = {
    [USD_ACCOUNT.id]: USD_ACCOUNT,
    [INR_ACCOUNT.id]: INR_ACCOUNT,
  };
  useDB.setState({ userId: USER_ID, profile: PROFILE, rows, outbox: [] });
});

describe('dataio — CSV import and Postgres constraint safety', () => {
  it('maps kind "transfer" to "expense" on import so Postgres check constraint is not violated', () => {
    const csv = `Date,Description,Amount,Type
2026-11-05,Transfer to Landlord,15000,Transfer
2026-11-06,Grocery Store,2500,Expense`;

    const preview = prepareCsvImportPreview(csv, { defaultAccountId: INR_ACCOUNT.id });
    expect(preview.items).toHaveLength(2);

    const { created } = commitCsvImport(preview.items);
    expect(created).toHaveLength(2);

    // If kind were 'transfer' with to_account_id: null, Postgres check (kind <> 'transfer' or to_account_id is not null) would fail
    expect(created[0].kind).toBe('expense');
    expect(created[0].to_account_id).toBeNull();
    expect(created[0].amount).toBe(1500000);
    expect(created[1].kind).toBe('expense');
  });

  it('correctly calculates amount_base and fx_rate when importing into a foreign currency account', () => {
    const csv = `Date,Description,Amount,Type
2026-11-05,Blue Bottle Coffee,12.50,Expense`;

    const preview = prepareCsvImportPreview(csv, { defaultAccountId: USD_ACCOUNT.id });
    expect(preview.items).toHaveLength(1);

    const { created } = commitCsvImport(preview.items);
    expect(created).toHaveLength(1);
    const txn = created[0];

    expect(txn.account_id).toBe(USD_ACCOUNT.id);
    expect(txn.currency).toBe('USD');
    expect(txn.amount).toBe(1250); // $12.50 in cents
    expect(txn.fx_rate).toBe(84.1);
    expect(txn.amount_base).toBe(105125); // 1250 * 84.1 = 105125 paise
  });

  it('exports transactions to CSV correctly', () => {
    const csv = `Date,Description,Amount,Type
2026-11-05,Blue Bottle Coffee,12.50,Expense`;
    const preview = prepareCsvImportPreview(csv, { defaultAccountId: USD_ACCOUNT.id });
    commitCsvImport(preview.items);

    const exported = exportTransactionsCsv();
    expect(exported).toContain('Blue Bottle Coffee');
    expect(exported).toContain('USD');
    expect(exported).toContain('12.50');
  });

  it('builds, exports and validates JSON backup envelopes', () => {
    const jsonStr = exportBackupJsonString();
    const result = validateBackupJson(jsonStr);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.backup.version).toBe(1);
      expect(result.backup.counts.accounts).toBe(2);
      expect(result.backup.data.profile?.id).toBe(USER_ID);
    }
  });

  it('rejects corrupt or invalid backup JSON', () => {
    expect(validateBackupJson('invalid json').ok).toBe(false);
    expect(validateBackupJson(JSON.stringify({ app: 'wrong-app' })).ok).toBe(false);
  });
});

const txnRow = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(), user_id: USER_ID, deleted_at: null, kind: 'expense', amount: 10000, currency: 'INR', fx_rate: 1,
  amount_base: 10000, account_id: INR_ACCOUNT.id, to_account_id: null, to_amount: null, category_id: null, payee_id: null,
  payee: 'Chai', mode_id: null, occurred_at: '2026-11-05T06:30:00.000Z', note: '', tags: [], status: 'cleared',
  needs_review: false, source: 'manual', recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null,
  my_share: null, exclude_from_budget: false, dedupe_key: null, meta: {}, created_at: '2026-11-05T06:30:00.000Z',
  updated_at: '2026-11-05T06:30:00.000Z', ...over,
}) as never;

describe('dataio — import undo and duplicate index', () => {
  it('undo soft-deletes exactly the created rows and nothing else', () => {
    const keep = txnRow({ payee: 'Existing', dedupe_key: 'keep-1' });
    putAll([['transactions', keep]]);
    const csv = `Date,Description,Amount,Type
2026-11-05,Alpha Store,100,Expense
2026-11-06,Beta Store,200,Expense`;
    const { created, undo } = commitCsvImport(prepareCsvImportPreview(csv, { defaultAccountId: INR_ACCOUNT.id }).items);
    expect(created).toHaveLength(2);
    const live = () => Object.values(useDB.getState().rows.transactions).filter((t) => !t.deleted_at);
    expect(live()).toHaveLength(3);
    undo();
    expect(live().map((t) => t.payee)).toEqual(['Existing']);
    for (const t of created) expect(useDB.getState().rows.transactions[t.id].deleted_at).toBeTruthy();
  });

  it('flags the same file as duplicates on a second pass (key and date+amount index agree with isDuplicate)', () => {
    const csv = `Date,Description,Amount,Type
2026-11-05,Alpha Store,100,Expense
2026-11-06,Beta Store,200,Expense`;
    commitCsvImport(prepareCsvImportPreview(csv, { defaultAccountId: INR_ACCOUNT.id }).items);
    const again = prepareCsvImportPreview(csv, { defaultAccountId: INR_ACCOUNT.id });
    expect(again.duplicateCount).toBe(2);
    expect(again.newCount).toBe(0);
  });

  it('previews 300 rows against 10,000 existing transactions quickly', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => txnRow({
      amount: 100 + i, payee: `Shop ${i}`, occurred_at: `2026-0${1 + (i % 9)}-15T06:30:00.000Z`, dedupe_key: `k-${i}`,
    }));
    putAll(rows.map((r) => ['transactions', r] as ['transactions', never]));
    const csv = 'Date,Description,Amount,Type\n' + Array.from({ length: 300 }, (_, i) => `2026-11-${String(1 + (i % 28)).padStart(2, '0')},Vendor ${i},${5000 + i},Expense`).join('\n');
    const t0 = performance.now();
    const preview = prepareCsvImportPreview(csv, { defaultAccountId: INR_ACCOUNT.id });
    expect(performance.now() - t0).toBeLessThan(400);
    expect(preview.items).toHaveLength(300);
    expect(preview.duplicateCount).toBe(0);
  });
});

describe('dataio — export round trip', () => {
  it('re-imports our own export with kind, amount, date, payee and category intact', () => {
    const food = { id: 'cat-food', user_id: USER_ID, name: 'Food', kind: 'expense', parent_id: null, deleted_at: null, system_key: null } as never;
    const salary = { id: 'cat-salary', user_id: USER_ID, name: 'Salary', kind: 'income', parent_id: null, deleted_at: null, system_key: null } as never;
    useDB.setState((s) => ({ rows: { ...s.rows, categories: { 'cat-food': food, 'cat-salary': salary } } }));
    putAll([
      ['transactions', txnRow({ id: 't1', kind: 'expense', amount: 24000, payee: 'Blue Tokai', category_id: 'cat-food', occurred_at: '2026-11-05T06:30:00.000Z' })],
      ['transactions', txnRow({ id: 't2', kind: 'income', amount: 9500000, amount_base: 9500000, payee: 'Acme Payroll', category_id: 'cat-salary', occurred_at: '2026-11-01T06:30:00.000Z' })],
      ['transactions', txnRow({ id: 't3', kind: 'transfer', amount: 500000, amount_base: 500000, payee: 'To savings', to_account_id: USD_ACCOUNT.id, occurred_at: '2026-11-02T06:30:00.000Z' })],
      ['transactions', txnRow({ id: 't4', kind: 'expense', amount: 90000, amount_base: 90000, my_share: 30000, payee: 'Group dinner', category_id: 'cat-food', occurred_at: '2026-11-03T06:30:00.000Z' })],
      ['transactions', txnRow({ id: 't5', kind: 'expense', amount: 1250, currency: 'USD', fx_rate: 84.1, amount_base: 105125, account_id: USD_ACCOUNT.id, payee: 'Coffee Abroad', occurred_at: '2026-11-04T06:30:00.000Z' })],
    ]);
    const exported = exportTransactionsCsv();
    const preview = prepareCsvImportPreview(exported, { defaultAccountId: INR_ACCOUNT.id });
    expect(preview.parseResult.rows).toHaveLength(5);
    const by = Object.fromEntries(preview.parseResult.rows.map((r) => [r.payee, r]));
    expect(by['Blue Tokai']).toMatchObject({ kind: 'expense', amount: 24000, date: '2026-11-05', categoryName: 'Food' });
    expect(by['Acme Payroll']).toMatchObject({ kind: 'income', amount: 9500000, date: '2026-11-01', categoryName: 'Salary' });
    expect(by['To savings']).toMatchObject({ kind: 'transfer', amount: 500000, date: '2026-11-02' });
    expect(by['Group dinner']).toMatchObject({ kind: 'expense', amount: 90000, date: '2026-11-03', categoryName: 'Food' });
    expect(by['Coffee Abroad']).toMatchObject({ kind: 'expense', amount: 1250, currency: 'USD', date: '2026-11-04' });
  });

  it('neutralises formulas in text cells but leaves the amount numeric, and the import reads the text back unchanged', () => {
    putAll([['transactions', txnRow({ id: 'f1', amount: 24000, payee: '=HYPERLINK("http://evil","x")', note: '@cmd', occurred_at: '2026-11-05T06:30:00.000Z' })]]);
    const exported = exportTransactionsCsv();
    expect(exported).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(exported).toContain(",'@cmd,");
    expect(exported).toMatch(/,240\.00,/);
    const row = prepareCsvImportPreview(exported, { defaultAccountId: INR_ACCOUNT.id }).parseResult.rows[0];
    expect(row.raw.Note).toBe('@cmd');
    expect(row.amount).toBe(24000);
  });
});

describe('dataio — backup and restore', () => {
  it('exports live rows only: no tombstones, no share links', () => {
    putAll([
      ['transactions', txnRow({ id: 'live-1' })],
      ['transactions', txnRow({ id: 'gone-1' })],
    ]);
    remove('transactions', 'gone-1');
    useDB.setState((s) => ({ rows: { ...s.rows, share_links: { sl1: { id: 'sl1', user_id: USER_ID, token_hash: 'abc', deleted_at: null } as never } } }));
    const env = buildBackupEnvelope();
    expect(env.data.transactions?.map((t) => t.id)).toEqual(['live-1']);
    expect('share_links' in env.data).toBe(false);
    expect(exportBackupJsonString()).not.toContain('token_hash');
  });

  it('restore writes only missing or newer rows, keeps newer local rows and reports a plan', () => {
    putAll([
      ['transactions', txnRow({ id: 'same', payee: 'Local newer' })],
      ['transactions', txnRow({ id: 'older-local', payee: 'Local old' })],
    ]);
    // putAll stamps "now": make local stamps explicit so the comparison is deterministic.
    useDB.setState((s) => ({
      rows: { ...s.rows, transactions: {
        ...s.rows.transactions,
        same: { ...s.rows.transactions.same, updated_at: '2026-12-01T00:00:00.000Z' },
        'older-local': { ...s.rows.transactions['older-local'], updated_at: '2026-01-01T00:00:00.000Z' },
      } },
    }));
    const backup = {
      version: 1, exportedAt: null, counts: {} as never,
      data: { profile: null, transactions: [
        txnRow({ id: 'same', payee: 'Backup older', updated_at: '2026-06-01T00:00:00.000Z' }),
        txnRow({ id: 'older-local', payee: 'Backup newer', updated_at: '2026-06-01T00:00:00.000Z' }),
        txnRow({ id: 'missing', payee: 'Brand new', updated_at: '2026-06-01T00:00:00.000Z' }),
        txnRow({ id: 'tomb', deleted_at: '2026-06-02T00:00:00.000Z', updated_at: '2026-06-02T00:00:00.000Z' }),
      ], share_links: [{ id: 'sl9', user_id: USER_ID }] },
    } as never;
    const plan = planBackupRestore(backup);
    expect(plan.perTable.transactions).toEqual({ add: 1, replace: 1, keepLocal: 1 });
    expect(plan.totals).toEqual({ add: 1, replace: 1, keepLocal: 1 });
    // planning is read-only
    expect(useDB.getState().rows.transactions.missing).toBeUndefined();

    const done = commitBackupRestore(backup);
    expect(done).toEqual(plan);
    const t = useDB.getState().rows.transactions;
    expect(t.same.payee).toBe('Local newer');
    expect(t['older-local'].payee).toBe('Backup newer');
    expect(t.missing.payee).toBe('Brand new');
    expect(t.tomb).toBeUndefined();
    expect(useDB.getState().rows.share_links.sl9).toBeUndefined();
    // a second restore of the same file changes nothing
    expect(planBackupRestore(backup).totals).toEqual({ add: 0, replace: 0, keepLocal: 3 });
  });

  it('never changes currency, timezone or month start while the ledger has transactions', () => {
    putAll([['transactions', txnRow({ id: 'x1' })]]);
    const incoming = { ...PROFILE, base_currency: 'USD', timezone: 'America/New_York', month_start_day: 15, display_name: 'Renamed', updated_at: '2999-01-01T00:00:00.000Z' };
    const backup = { version: 1, exportedAt: null, counts: {} as never, data: { profile: incoming, accounts: [] } } as never;
    const plan = planBackupRestore(backup);
    expect(plan.profileFieldsChanged).toEqual(['display_name']);
    commitBackupRestore(backup);
    const p = useDB.getState().profile!;
    expect(p.base_currency).toBe('INR');
    expect(p.timezone).toBe('Asia/Kolkata');
    expect(p.month_start_day).toBe(1);
    expect(p.display_name).toBe('Renamed');
  });

  it('applies currency, timezone and month start into an empty ledger and lists them', () => {
    const incoming = { ...PROFILE, base_currency: 'USD', timezone: 'America/New_York', month_start_day: 15 };
    const backup = { version: 1, exportedAt: null, counts: {} as never, data: { profile: incoming, accounts: [] } } as never;
    expect(planBackupRestore(backup).profileFieldsChanged.sort()).toEqual(['base_currency', 'month_start_day', 'timezone']);
    commitBackupRestore(backup);
    expect(useDB.getState().profile!.base_currency).toBe('USD');
  });
});
