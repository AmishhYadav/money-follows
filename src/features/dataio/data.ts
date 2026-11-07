// Import preview, CSV export, and versioned JSON backup/restore for the local-first store.

import { useDB, putMany, patch, patchProfile, TABLES, READ_ONLY, type TableName, type TableRow } from '@/data/store';
import { parseCsv, serializeCsv, type CsvColumnMapping, type CsvParseResult, type CsvPresetId, type ParsedCsvRow } from '@core/csv';
import { applyRules, matchPayeeMemory } from '@core/rules';
import { isDuplicate } from '@core/dedupe';
import { convert, lookupFallbackRate, minorDigits } from '@core/money';
import { localDateOf } from '@core/dates';
import { fold } from '@core/text';
import type { Currency, LocalDate, Profile, Rule, Transaction, UUID } from '@core/types';

export const BACKUP_SCHEMA_VERSION = 1;

const active = <T extends { deleted_at: string | null }>(rows: T[]) => rows.filter((row) => !row.deleted_at);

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
  opts: { preset?: CsvPresetId; mapping?: Partial<CsvColumnMapping>; defaultAccountId?: UUID | null } = {},
): PreparedImportPreview {
  const state = useDB.getState();
  const accounts = active(Object.values(state.rows.accounts));
  const categories = active(Object.values(state.rows.categories));
  const modes = active(Object.values(state.rows.payment_modes));
  const payees = active(Object.values(state.rows.payees));
  const rules = active(Object.values(state.rows.rules)) as Rule[];
  const existingTxns = active(Object.values(state.rows.transactions));
  const profile = state.profile;
  const defaultAcct = opts.defaultAccountId ? state.rows.accounts[opts.defaultAccountId] : undefined;
  const parseResult = parseCsv(rawCsv, {
    preset: opts.preset,
    mapping: opts.mapping,
    defaultCurrency: defaultAcct?.currency ?? profile?.base_currency ?? 'INR',
  });

  const fallbackAccountId = opts.defaultAccountId ?? profile?.settings.default_account_id ?? accounts[0]?.id ?? null;
  let newCount = 0;
  let duplicateCount = 0;
  let ruleMatchCount = 0;
  const timezone = profile?.timezone ?? 'UTC';

  const items = parseResult.rows.map((row): ImportPreviewItem => {
    let accountId = fallbackAccountId;
    if (row.accountName) {
      const af = fold(row.accountName);
      const found = accounts.find((a) =>
        fold(a.name) === af || fold(a.name).includes(af) || af.includes(fold(a.name)) ||
        (a.institution && fold(a.institution) === af),
      );
      if (found) accountId = found.id;
    }

    let categoryId: UUID | null = null;
    if (row.categoryName) {
      const cf = fold(row.categoryName);
      const found = categories.find((c) => c.parent_id !== null && (fold(c.name) === cf || c.system_key === cf)) ??
        categories.find((c) => fold(c.name) === cf || c.system_key === cf);
      if (found) categoryId = found.id;
    }

    let modeId: UUID | null = null;
    if (row.modeName) {
      const mf = fold(row.modeName);
      const found = modes.find((m) => fold(m.name) === mf || m.key === mf);
      if (found) modeId = found.id;
    }

    const memory = matchPayeeMemory(payees, row.payee || row.note);
    const initialPayee = memory?.name ?? row.payee;
    categoryId ??= memory?.category_id ?? null;
    modeId ??= memory?.mode_id ?? null;

    const applied = applyRules(rules, {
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
    if (applied.matchedRuleIds.length) ruleMatchCount++;

    const candidate = {
      dedupe_key: row.dedupeKey,
      amount: row.amount,
      date: row.date,
      kind: row.kind,
      account_id: applied.target.account_id ?? null,
      payee: applied.target.payee,
      note: applied.target.note,
    };
    const duplicate = isDuplicate(candidate, existingTxns, timezone);
    if (duplicate) duplicateCount++;
    else newCount++;

    return {
      row,
      selected: !duplicate,
      duplicate,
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

  return { parseResult, items, newCount, duplicateCount, ruleMatchCount };
}

function atLocalNoon(date: LocalDate, timeZone: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, day, 12);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(guess));
  const p = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
  const displayedAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return new Date(guess - (displayedAsUtc - guess)).toISOString();
}

function minorDecimal(value: number, currency: string): string {
  const digits = minorDigits(currency);
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(value));
  const factor = 10 ** digits;
  return digits ? `${sign}${Math.floor(abs / factor)}.${String(abs % factor).padStart(digits, '0')}` : `${sign}${abs}`;
}

/** Commits only the selected rows; the wizard calls this after the user confirms the preview. */
export function commitCsvImport(items: ImportPreviewItem[], preset: CsvPresetId = 'bank_generic'): Transaction[] {
  const chosen = items.filter((item) => item.selected);
  if (!chosen.length) return [];
  const state = useDB.getState();
  const userId = state.userId ?? state.profile?.id;
  if (!userId) throw new Error('Sign in before importing transactions.');
  const now = new Date().toISOString();
  const timezone = state.profile?.timezone ?? 'UTC';
  const baseCurrency = state.profile?.base_currency ?? 'INR';
  const existingPayees = active(Object.values(state.rows.payees));

  const created: Transaction[] = chosen.map((item) => {
    const memory = matchPayeeMemory(existingPayees, item.payee);
    const row = item.row;
    const acct = item.accountId ? state.rows.accounts[item.accountId] : undefined;
    const csvHasExplicitCurrency = Boolean(row.raw && Object.keys(row.raw).some((k) => /(curr|iso|ccy)/i.test(k) && row.raw[k]?.trim()));
    const currency = (csvHasExplicitCurrency && row.currency ? row.currency : acct?.currency || row.currency || baseCurrency) as Currency;
    const isBase = currency.toUpperCase() === baseCurrency.toUpperCase();
    const fx_rate = isBase ? 1 : (lookupFallbackRate(currency, baseCurrency) ?? 1);
    const amount_base = isBase ? row.amount : convert(row.amount, fx_rate, currency, baseCurrency);
    const kind = row.kind === 'transfer' ? 'expense' : row.kind;
    return {
      id: crypto.randomUUID(),
      user_id: userId,
      deleted_at: null,
      kind,
      amount: row.amount,
      currency,
      fx_rate,
      amount_base,
      account_id: item.accountId,
      to_account_id: null,
      to_amount: null,
      category_id: item.categoryId,
      payee_id: memory?.id ?? null,
      payee: item.payee || 'Entry',
      mode_id: item.modeId,
      occurred_at: atLocalNoon(row.date, timezone),
      note: item.note || '',
      tags: item.tags,
      status: 'cleared',
      needs_review: true,
      source: 'import',
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      exclude_from_budget: item.excludeFromBudget,
      dedupe_key: row.dedupeKey || null,
      meta: { via: 'import', preset, ...(row.ref ? { ref: row.ref } : {}) },
      created_at: now,
      updated_at: now,
    };
  });
  putMany('transactions', created);

  for (const id of new Set(chosen.flatMap((item) => item.matchedRuleIds))) {
    const rule = state.rows.rules[id];
    if (rule) {
      // The store mutation is deliberately separate from the imported rows; each count is incremented once per matched transaction below.
      const delta = chosen.filter((item) => item.matchedRuleIds.includes(id)).length;
      patch('rules', id, { applied_count: rule.applied_count + delta });
    }
  }
  return created;
}

/** Serializes live ledger transactions into an RFC-4180 CSV string for download. */
export function exportTransactionsCsv(opts: { startDate?: LocalDate; endDate?: LocalDate } = {}): string {
  const state = useDB.getState();
  const timezone = state.profile?.timezone ?? 'UTC';
  const accounts = new Map(Object.values(state.rows.accounts).map((a) => [a.id, a.name]));
  const categories = new Map(Object.values(state.rows.categories).map((c) => [c.id, c.name]));
  const modes = new Map(Object.values(state.rows.payment_modes).map((m) => [m.id, m.name]));
  const txns = active(Object.values(state.rows.transactions))
    .filter((txn) => {
      const date = localDateOf(txn.occurred_at, timezone);
      return (!opts.startDate || date >= opts.startDate) && (!opts.endDate || date <= opts.endDate);
    })
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  const headers = ['Date', 'Kind', 'Amount', 'Currency', 'Payee', 'Category', 'Account', 'Mode', 'Tags', 'Note', 'Source', 'Reviewed', 'DedupeKey'];
  return serializeCsv(headers, txns.map((txn) => {
    const date = localDateOf(txn.occurred_at, timezone);
    return {
      Date: date,
      Kind: txn.kind,
      Amount: minorDecimal(txn.amount, txn.currency),
      Currency: txn.currency,
      Payee: txn.payee ?? '',
      Category: txn.category_id ? categories.get(txn.category_id) ?? '' : '',
      Account: txn.account_id ? accounts.get(txn.account_id) ?? '' : '',
      Mode: txn.mode_id ? modes.get(txn.mode_id) ?? '' : '',
      Tags: txn.tags.join(', '),
      Note: txn.note ?? '',
      Source: txn.source,
      Reviewed: txn.needs_review ? 'no' : 'yes',
      DedupeKey: txn.dedupe_key ?? '',
    };
  }));
}

type BackupData = { profile: Profile | null } & Partial<{ [K in TableName]: TableRow[K][] }>;
export interface BackupEnvelope {
  app: 'money-follows';
  version: number;
  exported_at: string;
  data: BackupData;
}

export function buildBackupEnvelope(): BackupEnvelope {
  const state = useDB.getState();
  const data: BackupData = { profile: state.profile };
  for (const table of TABLES) {
    (data as Record<string, unknown>)[table] = Object.values(state.rows[table]);
  }
  return { app: 'money-follows', version: BACKUP_SCHEMA_VERSION, exported_at: new Date().toISOString(), data };
}

export function exportBackupJsonString(): string {
  return JSON.stringify(buildBackupEnvelope(), null, 2);
}

export interface ValidatedBackup {
  version: number;
  exportedAt: string | null;
  counts: { accounts: number; categories: number; transactions: number; budgets: number; recurring: number; people: number; loans: number; goals: number; rules: number };
  data: BackupData;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validRows(value: unknown): value is Array<Record<string, unknown>> {
  return Array.isArray(value) && value.every((row) => isObject(row) && typeof row.id === 'string' && typeof row.user_id === 'string');
}

/** Validates the envelope before exposing it to the restore confirmation UI. */
export function validateBackupJson(rawJson: string): { ok: true; backup: ValidatedBackup } | { ok: false; error: string } {
  if (!rawJson.trim()) return { ok: false, error: 'Backup file is empty.' };
  let parsed: unknown;
  try { parsed = JSON.parse(rawJson); } catch { return { ok: false, error: 'Invalid JSON file — could not parse.' }; }
  if (!isObject(parsed)) return { ok: false, error: 'Invalid backup format — expected a JSON object.' };
  if (parsed.app !== undefined && parsed.app !== 'money-follows') return { ok: false, error: 'This backup belongs to another app.' };
  if (typeof parsed.version !== 'number') return { ok: false, error: `Missing schema version. Expected version ${BACKUP_SCHEMA_VERSION}.` };
  if (parsed.version !== BACKUP_SCHEMA_VERSION) return { ok: false, error: `Unsupported backup schema version ${parsed.version}. This app only restores version ${BACKUP_SCHEMA_VERSION} backups.` };
  const rawData = isObject(parsed.data) ? parsed.data : parsed;
  const rawTables = isObject(rawData.tables) ? rawData.tables : rawData;
  const data: BackupData = { profile: isObject(rawData.profile) ? rawData.profile as unknown as Profile : null };
  for (const table of TABLES) {
    const rows = rawTables[table];
    if (rows === undefined) continue;
    if (!validRows(rows)) return { ok: false, error: `Backup collection “${table}” must contain rows with id and user_id.` };
    (data as Record<string, unknown>)[table] = rows;
  }
  if (!data.transactions && !data.accounts && !data.categories) {
    return { ok: false, error: 'Backup is missing ledger collections (accounts, categories, transactions).' };
  }
  const count = (table: TableName) => data[table]?.length ?? 0;
  return {
    ok: true,
    backup: {
      version: parsed.version,
      exportedAt: typeof parsed.exported_at === 'string' ? parsed.exported_at : null,
      counts: { accounts: count('accounts'), categories: count('categories'), transactions: count('transactions'), budgets: count('budgets'), recurring: count('recurrings'), people: count('people'), loans: count('loans'), goals: count('goals'), rules: count('rules') },
      data,
    },
  };
}

/** Upserts a validated backup into this signed-in owner's local store and sync queue. */
export function commitBackupRestore(validated: ValidatedBackup): void {
  if (validated.version !== BACKUP_SCHEMA_VERSION) throw new Error(`Refusing to restore unsupported schema version ${validated.version}`);
  const state = useDB.getState();
  const userId = state.userId ?? state.profile?.id;
  if (!userId) throw new Error('Sign in before restoring a backup.');
  if (validated.data.profile && state.profile) {
    const { id: _ignored, ...profileChanges } = validated.data.profile;
    patchProfile(profileChanges);
  }
  for (const table of TABLES) {
    if (READ_ONLY.has(table)) continue;
    const rows = validated.data[table];
    if (!rows?.length) continue;
    const scoped = rows.map((row) => ({ ...row, user_id: userId, deleted_at: row.deleted_at ?? null }));
    putMany(table, scoped as never);
  }
}
