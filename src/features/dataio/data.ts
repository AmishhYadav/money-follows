// Store helpers for CSV import preview & confirmation, CSV/JSON export, and schema-checked JSON restore.

import { store, newId, type LocalState } from '@/data/store';
import {
  parseCsv,
  serializeCsv,
  type CsvColumnMapping,
  type CsvParseResult,
  type CsvPresetId,
  type ParsedCsvRow,
} from '@core/csv';
import { applyRules, matchPayeeMemory } from '@core/rules';
import { isDuplicate } from '@core/dedupe';
import { minorToMajorString } from '@core/money';
import { fold } from '@core/text';
import type { ISODate, Transaction, UUID } from '@core/types';

export const BACKUP_SCHEMA_VERSION = 1;

export interface ImportPreviewItem {
  row: ParsedCsvRow;
  selected: boolean;
  duplicate: boolean;
  accountId: UUID | null;
  categoryId: UUID | null;
  modeId: UUID | null;
  payee: string;
  note: string;
  tags: string[];
  needsReview: boolean;
  excludeFromBudget: boolean;
  matchedRuleIds: UUID[];
}

export interface PreparedImportPreview {
  parseResult: CsvParseResult;
  items: ImportPreviewItem[];
  newCount: number;
  duplicateCount: number;
  ruleMatchCount: number;
}

export function prepareCsvImportPreview(
  rawCsv: string,
  opts: {
    preset?: CsvPresetId;
    mapping?: Partial<CsvColumnMapping>;
    defaultAccountId?: UUID | null;
  } = {},
): PreparedImportPreview {
  const s = store.getState();
  const parseResult = parseCsv(rawCsv, {
    preset: opts.preset,
    mapping: opts.mapping,
    defaultCurrency: s.profile?.currency ?? 'INR',
  });

  const activeAccounts = s.accounts.filter((a) => !a.archived && !a.deleted_at);
  const activeCategories = s.categories.filter((c) => !c.archived && !c.deleted_at);
  const activeModes = s.payment_modes.filter((m) => !m.archived && !m.deleted_at);
  const existingTxns = s.transactions.filter((t) => !t.deleted_at);

  const fallbackAccountId =
    opts.defaultAccountId ??
    activeAccounts.find((a) => a.is_default)?.id ??
    activeAccounts[0]?.id ??
    null;

  let newCount = 0;
  let duplicateCount = 0;
  let ruleMatchCount = 0;

  const items: ImportPreviewItem[] = parseResult.rows.map((row) => {
    // 1. Match account by name or fallback
    let accountId = fallbackAccountId;
    if (row.accountName) {
      const af = fold(row.accountName);
      const matchedAcct = activeAccounts.find(
        (a) =>
          fold(a.name) === af ||
          fold(a.name).includes(af) ||
          af.includes(fold(a.name)) ||
          (a.institution && fold(a.institution) === af),
      );
      if (matchedAcct) accountId = matchedAcct.id;
    }

    // 2. Match category by name/slug
    let categoryId: UUID | null = null;
    if (row.categoryName) {
      const cf = fold(row.categoryName);
      const matchedCat =
        activeCategories.find(
          (c) => c.parent_id !== null && (fold(c.name) === cf || c.slug === cf),
        ) ??
        activeCategories.find((c) => fold(c.name) === cf || c.slug === cf);
      if (matchedCat) categoryId = matchedCat.id;
    }

    // 3. Match payment mode
    let modeId: UUID | null = null;
    if (row.modeName) {
      const mf = fold(row.modeName);
      const matchedMode = activeModes.find(
        (m) => fold(m.name) === mf || m.slug === mf,
      );
      if (matchedMode) modeId = matchedMode.id;
    }

    // 4. Match payee memory
    const memPayee = matchPayeeMemory(s.payees, row.payee || row.note);
    const initialPayee = memPayee?.name ?? row.payee;
    if (!categoryId && memPayee?.default_category_id) {
      categoryId = memPayee.default_category_id;
    }
    if (!modeId && memPayee?.default_mode_id) {
      modeId = memPayee.default_mode_id;
    }

    // 5. Apply categorisation rules (never overwriting an explicit CSV category if already matched)
    const applied = applyRules(s.rules, {
      kind: row.kind,
      amount: row.amount,
      account_id: accountId,
      category_id: categoryId,
      mode_id: modeId,
      payee: initialPayee,
      note: row.note,
      tags: row.tags,
      source: 'import',
      needs_review: true,
      exclude_from_budget: false,
      manual_category: Boolean(categoryId),
    });

    if (applied.matchedRuleIds.length > 0) {
      ruleMatchCount++;
    }

    const dup = isDuplicate(
      {
        dedupe_key: row.dedupeKey,
        amount: row.amount,
        date: row.date,
        kind: row.kind,
        account_id: applied.target.account_id,
        payee: applied.target.payee,
        note: applied.target.note,
      },
      existingTxns,
    );

    if (dup) duplicateCount++;
    else newCount++;

    return {
      row,
      selected: !dup,
      duplicate: dup,
      accountId: applied.target.account_id ?? fallbackAccountId,
      categoryId: applied.target.category_id ?? null,
      modeId: applied.target.mode_id ?? null,
      payee: applied.target.payee || 'Entry',
      note: applied.target.note || '',
      tags: applied.target.tags ?? [],
      needsReview: applied.target.needs_review ?? true,
      excludeFromBudget: applied.target.exclude_from_budget ?? false,
      matchedRuleIds: applied.matchedRuleIds,
    };
  });

  return {
    parseResult,
    items,
    newCount,
    duplicateCount,
    ruleMatchCount,
  };
}

/**
 * Commits selected CSV import rows into the ledger inbox as a single undoable batch.
 * Never writes until the user confirms Step 4 of the ImportWizard.
 */
export function commitCsvImport(
  items: ImportPreviewItem[],
  preset: CsvPresetId = 'bank_generic',
): Transaction[] {
  const chosen = items.filter((item) => item.selected);
  if (chosen.length === 0) return [];

  const s = store.getState();
  const userId = s.profile?.id ?? ('00000000-0000-0000-0000-000000000000' as UUID);
  const now = new Date().toISOString();

  const created: Transaction[] = chosen.map((item) => ({
    id: newId(),
    user_id: userId,
    kind: item.row.kind,
    amount: item.row.amount,
    currency: item.row.currency || s.profile?.currency || 'INR',
    fx_rate: 1,
    native_amount: item.row.amount,
    account_id: item.accountId,
    to_account_id: null,
    category_id: item.categoryId,
    mode_id: item.modeId,
    date: item.row.date,
    time: null,
    payee: item.payee || 'Entry',
    note: item.note || '',
    tags: item.tags,
    attachment_path: null,
    recurring_id: null,
    parent_id: null,
    source: 'import',
    needs_review: true,
    exclude_from_budget: item.excludeFromBudget,
    dedupe_key: item.row.dedupeKey,
    meta: {
      via: 'import',
      preset,
      ...(item.row.ref ? { ref: item.row.ref } : {}),
    },
    created_at: now,
    updated_at: now,
    deleted_at: null,
  }));

  store.batch(
    () => {
      for (const txn of created) {
        store.upsert('transactions', txn);
      }
    },
    {
      label: `Imported ${created.length} ${created.length === 1 ? 'entry' : 'entries'} to inbox`,
      undo: () => {
        store.batch(() => {
          for (const txn of created) {
            store.softDelete('transactions', txn.id);
          }
        });
      },
    },
  );

  return created;
}

/**
 * Serializes ledger transactions into an RFC-4180 CSV string for download.
 */
export function exportTransactionsCsv(opts: {
  startDate?: ISODate;
  endDate?: ISODate;
} = {}): string {
  const s = store.getState();
  const acctMap = new Map(s.accounts.map((a) => [a.id, a.name]));
  const catMap = new Map(s.categories.map((c) => [c.id, c.name]));
  const modeMap = new Map(s.payment_modes.map((m) => [m.id, m.name]));

  const txns = s.transactions
    .filter((t) => {
      if (t.deleted_at) return false;
      if (opts.startDate && t.date < opts.startDate) return false;
      if (opts.endDate && t.date > opts.endDate) return false;
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const headers = [
    'Date',
    'Kind',
    'Amount',
    'Currency',
    'Payee',
    'Category',
    'Account',
    'Mode',
    'Tags',
    'Note',
    'Source',
    'Reviewed',
    'DedupeKey',
  ];

  const rows = txns.map((t) => ({
    Date: t.date,
    Kind: t.kind,
    Amount: minorToMajorString(t.amount),
    Currency: t.currency,
    Payee: t.payee,
    Category: t.category_id ? catMap.get(t.category_id) ?? '' : '',
    Account: t.account_id ? acctMap.get(t.account_id) ?? '' : '',
    Mode: t.mode_id ? modeMap.get(t.mode_id) ?? '' : '',
    Tags: (t.tags ?? []).join(', '),
    Note: t.note ?? '',
    Source: t.source,
    Reviewed: t.needs_review ? 'no' : 'yes',
    DedupeKey: t.dedupe_key ?? '',
  }));

  return serializeCsv(headers, rows);
}

export interface BackupEnvelope {
  app: 'money-follows';
  version: number;
  exported_at: string;
  data: Omit<LocalState, 'hydrated'>;
}

export function buildBackupEnvelope(): BackupEnvelope {
  const s = store.getState();
  return {
    app: 'money-follows',
    version: BACKUP_SCHEMA_VERSION,
    exported_at: new Date().toISOString(),
    data: {
      profile: s.profile,
      accounts: s.accounts,
      categories: s.categories,
      payment_modes: s.payment_modes,
      transactions: s.transactions,
      budgets: s.budgets,
      recurring: s.recurring,
      people: s.people,
      splits: s.splits,
      loans: s.loans,
      loan_payments: s.loan_payments,
      goals: s.goals,
      goal_contributions: s.goal_contributions,
      rules: s.rules,
      payees: s.payees,
      fx_rates: s.fx_rates,
    },
  };
}

export function exportBackupJsonString(): string {
  return JSON.stringify(buildBackupEnvelope(), null, 2);
}

export interface ValidatedBackup {
  version: number;
  exportedAt: string | null;
  counts: {
    accounts: number;
    categories: number;
    transactions: number;
    budgets: number;
    recurring: number;
    people: number;
    loans: number;
    goals: number;
    rules: number;
  };
  data: Partial<Omit<LocalState, 'hydrated'>>;
}

/**
 * Validates a JSON backup string, strictly enforcing `version === BACKUP_SCHEMA_VERSION` (1).
 * Refuses any other or missing schema version before any data is written.
 */
export function validateBackupJson(
  rawJson: string,
): { ok: true; backup: ValidatedBackup } | { ok: false; error: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: 'Backup file is empty.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON file — could not parse.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Invalid backup format — expected a JSON object.' };
  }

  const obj = parsed as Record<string, unknown>;
  const version = obj.version;

  if (typeof version !== 'number') {
    return {
      ok: false,
      error: `Missing schema version. Expected version ${BACKUP_SCHEMA_VERSION}.`,
    };
  }

  if (version !== BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup schema version ${version}. This app only restores version ${BACKUP_SCHEMA_VERSION} backups.`,
    };
  }

  const payload =
    obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : obj;

  if (
    !Array.isArray(payload.transactions) &&
    !Array.isArray(payload.accounts) &&
    !Array.isArray(payload.categories)
  ) {
    return {
      ok: false,
      error: 'Backup is missing ledger collections (accounts, categories, transactions).',
    };
  }

  const arrLen = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

  return {
    ok: true,
    backup: {
      version,
      exportedAt: typeof obj.exported_at === 'string' ? obj.exported_at : null,
      counts: {
        accounts: arrLen(payload.accounts),
        categories: arrLen(payload.categories),
        transactions: arrLen(payload.transactions),
        budgets: arrLen(payload.budgets),
        recurring: arrLen(payload.recurring),
        people: arrLen(payload.people),
        loans: arrLen(payload.loans),
        goals: arrLen(payload.goals),
        rules: arrLen(payload.rules),
      },
      data: payload as Partial<Omit<LocalState, 'hydrated'>>,
    },
  };
}

/**
 * Restores a validated backup into the store (`version === 1` only).
 */
export function commitBackupRestore(validated: ValidatedBackup): void {
  if (validated.version !== BACKUP_SCHEMA_VERSION) {
    throw new Error(`Refusing to restore unsupported schema version ${validated.version}`);
  }
  const d = validated.data;
  const current = store.getState();

  store.replaceAll({
    profile: d.profile !== undefined ? d.profile : current.profile,
    accounts: Array.isArray(d.accounts) ? d.accounts : current.accounts,
    categories: Array.isArray(d.categories) ? d.categories : current.categories,
    payment_modes: Array.isArray(d.payment_modes) ? d.payment_modes : current.payment_modes,
    transactions: Array.isArray(d.transactions) ? d.transactions : current.transactions,
    budgets: Array.isArray(d.budgets) ? d.budgets : current.budgets,
    recurring: Array.isArray(d.recurring) ? d.recurring : current.recurring,
    people: Array.isArray(d.people) ? d.people : current.people,
    splits: Array.isArray(d.splits) ? d.splits : current.splits,
    loans: Array.isArray(d.loans) ? d.loans : current.loans,
    loan_payments: Array.isArray(d.loan_payments) ? d.loan_payments : current.loan_payments,
    goals: Array.isArray(d.goals) ? d.goals : current.goals,
    goal_contributions: Array.isArray(d.goal_contributions)
      ? d.goal_contributions
      : current.goal_contributions,
    rules: Array.isArray(d.rules) ? d.rules : current.rules,
    payees: Array.isArray(d.payees) ? d.payees : current.payees,
    fx_rates: Array.isArray(d.fx_rates) ? d.fx_rates : current.fx_rates,
  });
}
