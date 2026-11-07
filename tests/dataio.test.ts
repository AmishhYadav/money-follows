import { beforeEach, describe, expect, it } from 'vitest';
import type { Account, Profile } from '@core/types.ts';
import { emptyRows, useDB } from '@/data/store';
import {
  commitCsvImport,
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

    const created = commitCsvImport(preview.items);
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

    const created = commitCsvImport(preview.items);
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

