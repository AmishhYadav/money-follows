// RFC-4180 CSV parser, serializer, and preset column mappers for Money Manager,
// Walnut/axio, Spendee, Splitwise, and generic Indian bank statements.

import type { ISODate, Minor, TransactionKind } from './types.ts';
import { isISODate, localDateOf } from './dates.ts';
import { minorDigits } from './money.ts';
import { cleanPayee, fold } from './text.ts';
import { dedupeKey } from './dedupe.ts';

export type CsvPresetId =
  | 'money_manager'
  | 'walnut'
  | 'spendee'
  | 'splitwise'
  | 'bank_generic'
  | 'custom';

export interface CsvColumnMapping {
  date?: string;
  amount?: string;
  debit?: string;
  credit?: string;
  direction?: string;
  payee?: string;
  note?: string;
  category?: string;
  account?: string;
  mode?: string;
  tags?: string;
  ref?: string;
  currency?: string;
}

export interface CsvPreset {
  id: CsvPresetId;
  name: string;
  description: string;
  headerHints: string[];
  defaultMapping: CsvColumnMapping;
}

export interface ParsedCsvRow {
  rowIndex: number;
  date: ISODate;
  amount: Minor;
  kind: TransactionKind;
  payee: string;
  note: string;
  categoryName: string | null;
  accountName: string | null;
  modeName: string | null;
  tags: string[];
  ref: string | null;
  currency: string;
  dedupeKey: string;
  raw: Record<string, string>;
}

export interface CsvParseResult {
  preset: CsvPresetId;
  headers: string[];
  mapping: CsvColumnMapping;
  rows: ParsedCsvRow[];
  skipped: { rowIndex: number; reason: string; raw: Record<string, string> }[];
}

export const CSV_PRESETS: Record<Exclude<CsvPresetId, 'custom'>, CsvPreset> = {
  money_manager: {
    id: 'money_manager',
    name: 'Money Manager',
    description: 'Realbyte Money Manager export (Date, Account, Category, Note, INR, Income/Expense)',
    headerHints: ['income/expense', 'subcategory', 'account', 'category'],
    defaultMapping: {
      date: 'Date',
      account: 'Account',
      category: 'Category',
      payee: 'Note',
      note: 'Description',
      amount: 'INR',
      direction: 'Income/Expense',
      currency: 'Currency',
    },
  },
  walnut: {
    id: 'walnut',
    name: 'Walnut / axio',
    description: 'Walnut or axio expense manager export (Date, Place, Amount, Dr/Cr, Account, Category)',
    headerHints: ['place', 'dr/cr', 'walnut', 'axio', 'expense'],
    defaultMapping: {
      date: 'Date',
      payee: 'Place',
      amount: 'Amount',
      direction: 'Dr/Cr',
      account: 'Account',
      category: 'Category',
      tags: 'Tags',
      note: 'Notes',
    },
  },
  spendee: {
    id: 'spendee',
    name: 'Spendee',
    description: 'Spendee wallet export (Date, Wallet, Type, Category name, Amount, Currency, Note, Labels)',
    headerHints: ['wallet', 'category name', 'labels', 'author'],
    defaultMapping: {
      date: 'Date',
      account: 'Wallet',
      direction: 'Type',
      category: 'Category name',
      amount: 'Amount',
      currency: 'Currency',
      note: 'Note',
      payee: 'Note',
      tags: 'Labels',
    },
  },
  splitwise: {
    id: 'splitwise',
    name: 'Splitwise',
    description: 'Splitwise group or friend CSV export (Date, Description, Category, Cost, Currency)',
    headerHints: ['cost', 'description', 'category', 'currency'],
    defaultMapping: {
      date: 'Date',
      payee: 'Description',
      note: 'Description',
      category: 'Category',
      amount: 'Cost',
      currency: 'Currency',
    },
  },
  bank_generic: {
    id: 'bank_generic',
    name: 'Bank statement CSV',
    description: 'HDFC, SBI, ICICI, Axis, Kotak or generic bank statement (Date, Narration, Debit, Credit)',
    headerHints: ['narration', 'particulars', 'withdrawal', 'deposit', 'debit', 'credit', 'chq'],
    defaultMapping: {
      date: 'Date',
      payee: 'Narration',
      note: 'Narration',
      debit: 'Debit',
      credit: 'Credit',
      amount: 'Amount',
      direction: 'Type',
      ref: 'Ref No.',
    },
  },
};

/**
 * RFC-4180 compliant CSV tokenizer supporting UTF-8 BOM, quoted fields,
 * embedded commas, embedded CR/LF newlines, and escaped double quotes `""`.
 */
export function parseCsvTable(input: string): string[][] {
  if (typeof input !== 'string') return [];
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (!text.trim()) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < n && text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        } else {
          inQuotes = false;
          i++;
          continue;
        }
      } else {
        field += ch;
        i++;
        continue;
      }
    }

    // An opening quote may follow spaces (`a, "b,c"`); the spaces before it are not data.
    if (ch === '"' && field.trim().length === 0) {
      field = '';
      inQuotes = true;
      i++;
      continue;
    }

    if (ch === ',') {
      row.push(field.trim());
      field = '';
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
      if (ch === '\r' && i + 1 < n && text[i + 1] === '\n') {
        i += 2;
      } else {
        i++;
      }
      continue;
    }

    field += ch;
    i++;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

const NUMERIC_CELL = /^[-+]?\d[\d,]*(?:\.\d+)?$/;
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Spreadsheet apps run a text cell that starts with `=`, `+`, `-`, `@`, tab or CR as a formula
 * (CSV/formula injection). Text like that gets a leading `'`; numbers (`-240.00`) are left alone.
 * `parseCsv` strips the apostrophe again, so our own export round-trips.
 */
export function neutralizeFormula(str: string): string {
  if (!FORMULA_START.test(str) || NUMERIC_CELL.test(str)) return str;
  return `'${str}`;
}

/** Inverse of `neutralizeFormula`: only an apostrophe sitting in front of a formula start is removed. */
export function restoreFormula(str: string): string {
  return str.length > 1 && str[0] === "'" && FORMULA_START.test(str[1]) ? str.slice(1) : str;
}

/**
 * Serializes a single CSV cell according to RFC-4180.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'string' ? neutralizeFormula(value) : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serializes headers and rows into an RFC-4180 CSV string.
 */
export function serializeCsv(
  headers: string[],
  rows: Array<Record<string, unknown> | unknown[]>,
): string {
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    if (Array.isArray(r)) {
      lines.push(r.map(escapeCsvCell).join(','));
    } else {
      lines.push(headers.map((h) => escapeCsvCell(r[h])).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}

export const formatCsv = serializeCsv;

/**
 * Detects which CSV preset best matches a list of column headers.
 */
export function detectCsvPreset(headers: string[]): CsvPresetId {
  const norm = headers.map((h) => h.trim().toLowerCase());
  const has = (kw: string) => norm.some((h) => h === kw || h.includes(kw));

  if (has('income/expense') || (has('subcategory') && (has('inr') || has('account')))) {
    return 'money_manager';
  }
  if (has('wallet') && (has('category name') || has('labels'))) {
    return 'spendee';
  }
  if (has('place') && (has('dr/cr') || has('tags') || has('notes'))) {
    return 'walnut';
  }
  if (has('cost') && has('description') && has('category')) {
    return 'splitwise';
  }
  return 'bank_generic';
}

function findHeaderMatch(headers: string[], candidates: string[]): string | undefined {
  const lowerMap = new Map<string, string>();
  for (const h of headers) {
    lowerMap.set(h.trim().toLowerCase(), h);
  }
  for (const cand of candidates) {
    const exact = lowerMap.get(cand.toLowerCase());
    if (exact) return exact;
  }
  for (const cand of candidates) {
    const cl = cand.toLowerCase();
    for (const [hl, orig] of lowerMap.entries()) {
      if (hl.includes(cl)) return orig;
    }
  }
  return undefined;
}

/**
 * Resolves a complete `CsvColumnMapping` against the actual headers in the file.
 */
export function resolveColumnMapping(
  headers: string[],
  preset: CsvPresetId = 'bank_generic',
  overrides: Partial<CsvColumnMapping> = {},
): CsvColumnMapping {
  const mapping: CsvColumnMapping = {
    date: findHeaderMatch(headers, [
      'Date',
      'Txn Date',
      'Transaction Date',
      'Value Date',
      'Posting Date',
      'Time',
    ]),
    amount: findHeaderMatch(headers, ['Amount', 'INR', 'Cost', 'Value', 'Transaction Amount']),
    debit: findHeaderMatch(headers, [
      'Debit',
      'Withdrawal Amt.',
      'Withdrawal Amount',
      'Withdrawal',
      'Debit Amount',
      'Dr Amount',
    ]),
    credit: findHeaderMatch(headers, [
      'Credit',
      'Deposit Amt.',
      'Deposit Amount',
      'Deposit',
      'Credit Amount',
      'Cr Amount',
    ]),
    direction: findHeaderMatch(headers, [
      'Income/Expense',
      'Dr/Cr',
      'Type',
      'Transaction Type',
      'Cr/Dr',
      'Direction',
      'Kind',
    ]),
    payee: findHeaderMatch(headers, [
      'Place',
      'Merchant',
      'Payee',
      'Narration',
      'Description',
      'Particulars',
      'Note',
      'Remarks',
    ]),
    note: findHeaderMatch(headers, [
      'Description',
      'Notes',
      'Note',
      'Narration',
      'Particulars',
      'Remarks',
    ]),
    category: findHeaderMatch(headers, ['Category name', 'Category', 'Subcategory']),
    account: findHeaderMatch(headers, ['Account', 'Wallet', 'Account Name', 'Bank']),
    mode: findHeaderMatch(headers, ['Mode', 'Payment Mode', 'Method', 'Channel']),
    tags: findHeaderMatch(headers, ['Tags', 'Labels', 'Tag']),
    ref: findHeaderMatch(headers, [
      'Ref No.',
      'Chq./Ref.No.',
      'Reference',
      'Ref',
      'UTR',
      'Transaction ID',
    ]),
    currency: findHeaderMatch(headers, ['Currency', 'Curr', 'ISO Currency']),
  };

  if (preset !== 'custom' && CSV_PRESETS[preset]) {
    const def = CSV_PRESETS[preset].defaultMapping;
    for (const [k, colName] of Object.entries(def) as [keyof CsvColumnMapping, string][]) {
      if (colName) {
        const matched = findHeaderMatch(headers, [colName]);
        if (matched) mapping[k] = matched;
      }
    }
  }

  for (const [k, v] of Object.entries(overrides) as [keyof CsvColumnMapping, string | undefined][]) {
    if (v !== undefined) mapping[k] = v;
  }

  return mapping;
}

const MONTH_INDEX: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/**
 * Parses a date string from Indian bank / expense app CSVs into `YYYY-MM-DD`.
 */
export function parseCsvDate(raw: string, timeZone?: string): ISODate | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 0. ISO instant with `Z` or an offset: the calendar day depends on the owner's timezone
  // (2026-11-07T20:00:00Z is already 8 November in Asia/Kolkata).
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const ms = Date.parse(trimmed.replace(' ', 'T').replace(/\s+/g, ''));
    if (Number.isFinite(ms)) {
      try {
        return localDateOf(new Date(ms).toISOString(), timeZone || 'UTC');
      } catch {
        // unknown timezone name: fall through to the date prefix below
      }
    }
  }

  // 1. ISO date prefix `YYYY-MM-DD` (handles naive ISO timestamps too)
  const isoPrefix = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoPrefix) {
    const candidate = `${isoPrefix[1]}-${isoPrefix[2]}-${isoPrefix[3]}`;
    if (isISODate(candidate)) return candidate;
  }

  // 2. `YYYY/MM/DD`
  const ymdSlash = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})/.exec(trimmed);
  if (ymdSlash) {
    const candidate = `${ymdSlash[1]}-${String(Number(ymdSlash[2])).padStart(2, '0')}-${String(Number(ymdSlash[3])).padStart(2, '0')}`;
    if (isISODate(candidate)) return candidate;
  }

  // 3. `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY`, or 2-digit year `DD/MM/YY`
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(trimmed);
  if (dmy) {
    let p1 = Number(dmy[1]);
    let p2 = Number(dmy[2]);
    const yRaw = dmy[3];
    const year = yRaw.length === 2 ? (Number(yRaw) >= 70 ? 1900 + Number(yRaw) : 2000 + Number(yRaw)) : Number(yRaw);
    // Default to DD/MM/YYYY (Indian standard); swap if p1 <= 12 and p2 > 12 (US MM/DD/YYYY)
    let day = p1;
    let month = p2;
    if (month > 12 && day <= 12) {
      day = p2;
      month = p1;
    }
    const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (isISODate(candidate)) return candidate;
  }

  // 4. `DD MMM YYYY` or `DD-MMM-YYYY` or `DD-MMM-YY` (e.g. `07 Nov 2026`, `07-Nov-26`)
  const dMonY = /^(\d{1,2})[\s/-]+([A-Za-z]{3,9})[\s,/-]+(\d{2,4})/.exec(trimmed);
  if (dMonY) {
    const day = Number(dMonY[1]);
    const month = MONTH_INDEX[dMonY[2].toLowerCase()];
    const yRaw = dMonY[3];
    const year = yRaw.length === 2 ? 2000 + Number(yRaw) : Number(yRaw);
    if (month) {
      const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (isISODate(candidate)) return candidate;
    }
  }

  // 5. `MMM DD, YYYY` (e.g. `Nov 07, 2026`)
  const monDY = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/.exec(trimmed);
  if (monDY) {
    const month = MONTH_INDEX[monDY[1].toLowerCase()];
    const day = Number(monDY[2]);
    const year = Number(monDY[3]);
    if (month) {
      const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (isISODate(candidate)) return candidate;
    }
  }

  return null;
}

/**
 * Parses a formatted currency/number cell into `{ amount: Minor, sign: -1 | 1, dirHint: 'debit' | 'credit' | null }`.
 */
export function parseCsvAmount(raw: string): {
  amount: Minor;
  sign: -1 | 1;
  dirHint: 'debit' | 'credit' | null;
} | null {
  if (!raw) return null;
  let s = raw.trim();
  if (!s || s === '-' || s === '--') return null;

  let sign: -1 | 1 = 1;
  let dirHint: 'debit' | 'credit' | null = null;

  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    dirHint = 'debit';
    s = s.slice(1, -1).trim();
  }
  if (/\b(?:dr|debit)\b\.?$/i.test(s)) {
    dirHint = 'debit';
    s = s.replace(/\b(?:dr|debit)\b\.?$/i, '').trim();
  } else if (/\b(?:cr|credit)\b\.?$/i.test(s)) {
    dirHint = 'credit';
    s = s.replace(/\b(?:cr|credit)\b\.?$/i, '').trim();
  }

  if (s.startsWith('-')) {
    sign = -1;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }

  // Remove currency symbols and commas
  const cleaned = s.replace(/(?:₹|rs\.?|inr|\$|€|£|,|\s)/gi, '');
  if (!cleaned || !/^\d+(?:\.\d+)?$/.test(cleaned)) return null;

  const num = Number(cleaned);
  if (!Number.isFinite(num) || num === 0) return null;

  return {
    amount: Math.round(num * 100),
    sign,
    dirHint,
  };
}

function resolveKind(
  dirRaw: string | undefined,
  sign: -1 | 1,
  dirHint: 'debit' | 'credit' | null,
  preset: CsvPresetId,
  signedColumn = false,
): TransactionKind {
  const d = (dirRaw ?? '').trim().toLowerCase();
  if (d === 'transfer' || d === 'transfer-out' || d === 'transfer-in') {
    return 'transfer';
  }
  if (
    d === 'income' ||
    d === 'cr' ||
    d === 'credit' ||
    d === 'inflow' ||
    d === 'deposit' ||
    d === 'refund' ||
    dirHint === 'credit'
  ) {
    return 'income';
  }
  if (
    d === 'expense' ||
    d === 'dr' ||
    d === 'debit' ||
    d === 'outflow' ||
    d === 'withdrawal' ||
    dirHint === 'debit'
  ) {
    return 'expense';
  }
  // A balance correction has no direction of its own: its sign says which way it moved.
  if (d === 'adjustment') return sign < 0 ? 'expense' : 'income';
  // In Spendee, negative amounts are expenses and positive amounts are income. A bank file with
  // one signed Amount column and no direction column reads the same way.
  if (preset === 'spendee' || signedColumn) {
    return sign < 0 ? 'expense' : 'income';
  }
  return 'expense';
}

/**
 * Some Indian bank exports are nominally CSV but leave the commas in lakh-formatted
 * amounts unquoted.  For example, a six-column row can arrive as nine cells when
 * `1,25,000.00` and `46,000.00` are in the credit and balance columns.  Keep the
 * RFC-4180 tokenizer strict, then repair only surplus cells that can unambiguously
 * form bank-money columns.
 */
function isBankMoneyHeader(header: string): boolean {
  // `Dr/Cr` is a direction marker, unlike separate `Dr` and `Cr` amount columns.
  if (/^\s*(?:dr|cr)\.?\s*\/\s*(?:dr|cr)\.?\s*$/i.test(header)) return false;
  return /\b(?:debit|credit|withdrawal|deposit|amount|balance|dr|cr)\b/i.test(
    header.replace(/[._/()-]+/g, ' '),
  );
}

function isLooseBankMoneyCell(parts: string[]): boolean {
  if (parts.length === 1 && !parts[0].trim()) return true;
  if (parts.some((part) => !part.trim())) return false;

  let value = parts.map((part) => part.trim()).join(',');
  value = value
    .replace(/^\(\s*/, '')
    .replace(/\s*\)$/, '')
    .replace(/^(?:₹|rs\.?|inr)\s*/i, '')
    .replace(/\s*(?:dr|cr|debit|credit)\.?$/i, '')
    .replace(/^[+-]/, '')
    .trim();

  // Accept ungrouped amounts plus conventional international and Indian/lakh
  // grouping. Reject malformed partitions such as `000,2,000`, which prevents a
  // leading fragment from being mistaken for a complete debit or credit amount.
  const integer = '(?:0|[1-9]\\d*)';
  const grouped =
    '(?:[1-9]\\d{0,2}(?:,\\d{3})+|[1-9]\\d{0,2}(?:,\\d{2})*,\\d{3})';
  return new RegExp(`^(?:${integer}|${grouped})(?:\\.\\d{1,2})?$`).test(value);
}

function repairLooseBankAmounts(cells: string[], headers: string[]): string[] {
  if (cells.length <= headers.length) return cells;

  const moneyColumns = headers.map(isBankMoneyHeader);
  if (!moneyColumns.some(Boolean)) return cells;

  const memo = new Map<string, string[] | null>();
  const partition = (headerIndex: number, cellIndex: number): string[] | null => {
    const key = `${headerIndex}:${cellIndex}`;
    if (memo.has(key)) return memo.get(key) ?? null;

    if (headerIndex === headers.length) {
      const complete = cellIndex === cells.length ? [] : null;
      memo.set(key, complete);
      return complete;
    }

    const remainingHeaders = headers.length - headerIndex - 1;
    let result: string[] | null = null;

    if (!moneyColumns[headerIndex]) {
      if (cellIndex < cells.length) {
        const rest = partition(headerIndex + 1, cellIndex + 1);
        if (rest) result = [cells[cellIndex], ...rest];
      }
    } else {
      const maxEnd = cells.length - remainingHeaders;
      for (let end = cellIndex + 1; end <= maxEnd; end++) {
        const amountParts = cells.slice(cellIndex, end);
        if (!isLooseBankMoneyCell(amountParts)) continue;
        const rest = partition(headerIndex + 1, end);
        if (rest) {
          result = [amountParts.map((part) => part.trim()).join(','), ...rest];
          break;
        }
      }
    }

    memo.set(key, result);
    return result;
  };

  return partition(0, 0) ?? cells;
}

/**
 * Parses a CSV string using either an auto-detected preset, a specified `CsvPresetId`,
 * or an explicit `CsvColumnMapping`.
 */
export function parseCsv(
  rawText: string,
  presetOrOptions?:
    | CsvPresetId
    | {
        preset?: CsvPresetId;
        mapping?: Partial<CsvColumnMapping>;
        defaultCurrency?: string;
        /** Owner's IANA timezone, used to read ISO timestamps that carry `Z` or an offset. */
        timeZone?: string;
      },
): CsvParseResult {
  const table = parseCsvTable(rawText);
  if (table.length === 0) {
    return {
      preset: 'bank_generic',
      headers: [],
      mapping: {},
      rows: [],
      skipped: [],
    };
  }

  // Find the header row (some bank statements have 1-3 title lines before the actual header row)
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(table.length, 10); i++) {
    const candidate = table[i];
    if (
      candidate.length >= 3 &&
      candidate.some((c) => /\b(?:date|time)\b/i.test(c)) &&
      candidate.some((c) => /\b(?:amount|inr|cost|debit|credit|withdrawal|deposit)\b/i.test(c))
    ) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = table[headerRowIdx].map((h) => h.trim());
  const opts =
    typeof presetOrOptions === 'string' ? { preset: presetOrOptions } : (presetOrOptions ?? {});
  const detectedPreset = opts.preset ?? detectCsvPreset(headers);
  const mapping = resolveColumnMapping(headers, detectedPreset, opts.mapping);
  const defaultCurrency = opts.defaultCurrency ?? 'INR';
  const timeZone = opts.timeZone;

  const headerIndex = new Map<string, number>();
  headers.forEach((h, idx) => {
    if (!headerIndex.has(h)) headerIndex.set(h, idx);
  });

  const getCell = (row: string[], colName: string | undefined): string => {
    if (!colName) return '';
    const idx = headerIndex.get(colName);
    if (idx === undefined || idx < 0 || idx >= row.length) return '';
    return restoreFormula(row[idx]?.trim() ?? '');
  };

  // A single signed Amount column (some negatives, no debit/credit pair, no direction column)
  // means negative = expense, positive = income. All-positive files keep reading as expenses.
  const hasDirectionColumn = Boolean(mapping.direction);
  const hasSplitColumns = Boolean(mapping.debit || mapping.credit);
  const amountIdx = mapping.amount ? headerIndex.get(mapping.amount) : undefined;
  let signedColumn = false;
  if (
    (detectedPreset === 'bank_generic' || detectedPreset === 'custom') &&
    !hasSplitColumns &&
    !hasDirectionColumn &&
    amountIdx !== undefined
  ) {
    for (let r = headerRowIdx + 1; r < table.length; r++) {
      const p = parseCsvAmount(table[r][amountIdx] ?? '');
      if (p && p.sign < 0 && p.dirHint === null) {
        signedColumn = true;
        break;
      }
    }
  }

  const rows: ParsedCsvRow[] = [];
  const skipped: { rowIndex: number; reason: string; raw: Record<string, string> }[] = [];
  const seenKeys = new Map<string, number>();

  for (let rIdx = headerRowIdx + 1; rIdx < table.length; rIdx++) {
    const cells =
      detectedPreset === 'bank_generic'
        ? repairLooseBankAmounts(table[rIdx], headers)
        : table[rIdx];
    const rawObj: Record<string, string> = {};
    headers.forEach((h, i) => {
      rawObj[h] = restoreFormula(cells[i] ?? '');
    });

    const dateStr = getCell(cells, mapping.date);
    const date = parseCsvDate(dateStr, timeZone);
    if (!date) {
      skipped.push({ rowIndex: rIdx, reason: 'Invalid or missing date', raw: rawObj });
      continue;
    }

    // Extract amount from either Debit/Credit columns or unified Amount column
    let amount: Minor | null = null;
    let kind: TransactionKind = 'expense';

    const debitStr = getCell(cells, mapping.debit);
    const creditStr = getCell(cells, mapping.credit);
    const amountStr = getCell(cells, mapping.amount);
    const dirStr = getCell(cells, mapping.direction);

    const parsedDebit = parseCsvAmount(debitStr);
    const parsedCredit = parseCsvAmount(creditStr);

    if (parsedDebit && parsedDebit.amount > 0) {
      amount = parsedDebit.amount;
      kind = 'expense';
    } else if (parsedCredit && parsedCredit.amount > 0) {
      amount = parsedCredit.amount;
      kind = 'income';
    } else {
      const parsedAmt = parseCsvAmount(amountStr);
      if (parsedAmt && parsedAmt.amount > 0) {
        amount = parsedAmt.amount;
        kind = resolveKind(dirStr, parsedAmt.sign, parsedAmt.dirHint, detectedPreset, signedColumn);
      }
    }

    if (!amount || amount <= 0) {
      skipped.push({ rowIndex: rIdx, reason: 'Zero or non-numeric amount', raw: rawObj });
      continue;
    }

    const rawPayee = getCell(cells, mapping.payee);
    const rawNote = getCell(cells, mapping.note);

    // Skip Splitwise "Total balance" summary rows
    if (
      detectedPreset === 'splitwise' &&
      /^total\s+balance$/i.test((rawPayee || rawNote).trim())
    ) {
      skipped.push({ rowIndex: rIdx, reason: 'Summary row', raw: rawObj });
      continue;
    }

    const cleanedPayee = cleanPayee(rawPayee || rawNote);
    const note = rawNote || rawPayee || '';
    const categoryName = getCell(cells, mapping.category) || null;
    const accountName = getCell(cells, mapping.account) || null;
    const modeName = getCell(cells, mapping.mode) || null;
    const ref = getCell(cells, mapping.ref) || null;
    const currency = (getCell(cells, mapping.currency) || defaultCurrency).toUpperCase();
    // Amounts are parsed as hundredths; currencies with another number of decimals (JPY 0, KWD 3) rescale.
    const digits = minorDigits(currency);
    if (digits !== 2) {
      amount = digits === 0 ? Math.round(amount / 100) : Math.round(amount * 10 ** (digits - 2));
      if (amount <= 0) {
        skipped.push({ rowIndex: rIdx, reason: 'Zero or non-numeric amount', raw: rawObj });
        continue;
      }
    }

    const rawTags = getCell(cells, mapping.tags);
    const tags = rawTags
      ? rawTags
          .split(/[,;|#]+/)
          .map((t) => fold(t).replace(/\s+/g, '-'))
          .filter(Boolean)
      : [];

    const baseKey = dedupeKey({
      bankRef: ref,
      accountId: accountName,
      amount,
      direction: kind,
      date,
      payee: cleanedPayee,
      note,
    });
    const prevCount = seenKeys.get(baseKey) ?? 0;
    seenKeys.set(baseKey, prevCount + 1);
    const finalDedupeKey =
      prevCount === 0
        ? baseKey
        : dedupeKey({
            accountId: accountName,
            amount,
            direction: kind,
            date,
            payee: cleanedPayee,
            note,
            occurrence: prevCount + 1,
          });

    rows.push({
      rowIndex: rIdx,
      date,
      amount,
      kind,
      payee: cleanedPayee || 'Entry',
      note,
      categoryName,
      accountName,
      modeName,
      tags,
      ref,
      currency,
      dedupeKey: finalDedupeKey,
      raw: rawObj,
    });
  }

  return {
    preset: detectedPreset,
    headers,
    mapping,
    rows,
    skipped,
  };
}
