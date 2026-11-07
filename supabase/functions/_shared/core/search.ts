// Search and the day-grouped Activity list. Pure and dependency-free (explicit .ts imports), so the
// app and the Claude connector agree on what a query means.
//
// Syntax (every token must match; case and accents are ignored):
//   swiggy            a word in the payee, note, tags, category, account, mode or a person's name
//   "late night"      a phrase
//   >500  >=500  <2k  =240  500-1000   amounts in rupees (k = thousand, l = lakh); a bare 240 is "amount 240 or the text 240"
//   #trip             a tag (prefix: #tri finds trip)
//   @rahul            a person on the split or who paid
//   upi               a payment mode is just a word
//   cat:food  acct:hdfc  mode:cash  source:sms  kind:expense  payee:zomato  note:rent
//   is:review|pending|split|excluded|refund|uncategorised|expense|income|transfer
//   has:receipt|note|tags
//   date:2026-11  date:2026-11-03  date:today|yesterday  after:2026-11-01 (inclusive)  before:2026-11-08 (exclusive)
//   min:500  max:2000
//   -word  -#tag  -cat:food   leading minus excludes

import type { Currency, LocalDate, Minor, Transaction, TransactionLine } from './types.ts';
import { addDays, localDateOf } from './dates.ts';
import { incomeOf, spendParts } from './ledger.ts';
import { parseAmount } from './money.ts';

// ─── text ───────────────────────────────────────────────────────────────────

/** Lower-case, accents removed. */
export function fold(s: string | null | undefined): string {
  return s ? s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '') : '';
}

/** Raw tokens, quotes kept: `cat:"Food delivery" #trip` → [`cat:"Food delivery"`, `#trip`]. */
export function tokenize(query: string): string[] {
  return query.match(/(?:[^\s"]+|"[^"]*"?)+/g) ?? [];
}

const unquote = (s: string) => s.replace(/"/g, '');
const quoteIf = (s: string) => (/\s/.test(s) ? `"${s}"` : s);

const KEY_ALIASES: Record<string, string> = {
  cat: 'cat', category: 'cat',
  acct: 'acct', account: 'acct',
  mode: 'mode', source: 'source', kind: 'kind', payee: 'payee', note: 'note',
  is: 'is', has: 'has',
  tag: 'tag', person: 'person', with: 'person',
  date: 'date', on: 'date', after: 'after', since: 'after', before: 'before',
  min: 'min', max: 'max',
};

/** The canonical key of a raw token (`cat`, `tag`, `person`, `date`…), or null for words and amounts. */
export function tokenKey(raw: string): string | null {
  const t = raw.startsWith('-') ? raw.slice(1) : raw;
  if (t.startsWith('#') && t.length > 1) return 'tag';
  if (t.startsWith('@') && t.length > 1) return 'person';
  const m = /^([a-z]+):./i.exec(t);
  return m ? (KEY_ALIASES[m[1].toLowerCase()] ?? null) : null;
}

/** The value of the first token with this key (`getToken('cat:food #x', 'cat')` → "food"). */
export function getToken(query: string, key: string): string | null {
  for (const raw of tokenize(query)) {
    if (raw.startsWith('-') || tokenKey(raw) !== key) continue;
    const t = raw.replace(/^[#@]/, '');
    return unquote(raw.startsWith('#') || raw.startsWith('@') ? t : raw.slice(raw.indexOf(':') + 1));
  }
  return null;
}

/** Replace every token with this key by one `key:value` token (or remove them when value is null). */
export function setToken(query: string, key: string, value: string | null): string {
  const kept = tokenize(query).filter((raw) => raw.startsWith('-') || tokenKey(raw) !== key);
  if (value !== null && value !== '') kept.push(`${key}:${quoteIf(value)}`);
  return kept.join(' ');
}

// ─── parsing ────────────────────────────────────────────────────────────────

export type AmountOp = '>' | '>=' | '<' | '<=' | '=';

export type Term = { neg: boolean } & (
  | { t: 'text'; v: string }
  | { t: 'amount'; op: AmountOp; v: Minor }
  | { t: 'range'; lo: Minor; hi: Minor }
  | { t: 'num'; v: Minor; text: string }
  | { t: 'tag'; v: string }
  | { t: 'person'; v: string }
  | { t: 'field'; key: 'cat' | 'acct' | 'mode' | 'source' | 'payee' | 'note'; v: string }
  | { t: 'is'; v: string }
  | { t: 'has'; v: string }
  | { t: 'date'; lo: LocalDate; hi: LocalDate }
  | { t: 'after'; lo: LocalDate }
  | { t: 'before'; lo: LocalDate }
);

export interface ParseEnv {
  currency: Currency;
  today: LocalDate;
}

/** "500", "1,200.50", "5k", "1.5l" → minor units, or null. */
export function parseMajor(text: string, currency: Currency): Minor | null {
  const m = /^(.*?)([kl])?$/i.exec(text.trim());
  if (!m || !m[1]) return null;
  const base = parseAmount(m[1], currency);
  if (base === null || base < 0) return null;
  if (!m[2]) return base;
  const out = base * (m[2].toLowerCase() === 'k' ? 1000 : 100_000);
  return Number.isSafeInteger(out) ? out : null;
}

/** "today", "yesterday", "2026", "2026-11", "2026-11-03" → an inclusive date range, or null. */
export function dateRange(text: string, today: LocalDate): [LocalDate, LocalDate] | null {
  const s = text.trim().toLowerCase();
  if (s === 'today') return [today, today];
  if (s === 'yesterday') return [addDays(today, -1), addDays(today, -1)];
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return [d, d];
  }
  m = /^(\d{4})-(\d{1,2})$/.exec(s);
  if (m) {
    const mo = m[2].padStart(2, '0');
    if (Number(mo) < 1 || Number(mo) > 12) return null;
    const first = `${m[1]}-${mo}-01`;
    return [first, `${m[1]}-${mo}-${String(new Date(Date.UTC(Number(m[1]), Number(mo), 0)).getUTCDate()).padStart(2, '0')}`];
  }
  m = /^(\d{4})$/.exec(s);
  if (m) return [`${m[1]}-01-01`, `${m[1]}-12-31`];
  return null;
}

const NUM = String.raw`\d[\d,]*(?:\.\d+)?[kl]?`;

function parseRaw(raw: string, env: ParseEnv): Term {
  let neg = false;
  let t = raw;
  if (t.length > 1 && t[0] === '-' && !/^-\d/.test(t)) {
    neg = true;
    t = t.slice(1);
  }
  const word = (): Term => ({ neg, t: 'text', v: fold(unquote(t)) });

  if (t[0] === '#' && t.length > 1) return { neg, t: 'tag', v: fold(unquote(t.slice(1))) };
  if (t[0] === '@' && t.length > 1) return { neg, t: 'person', v: fold(unquote(t.slice(1))) };

  const op = /^(>=|<=|>|<|=)(.+)$/.exec(t);
  if (op) {
    const v = parseMajor(op[2], env.currency);
    return v === null ? word() : { neg, t: 'amount', op: op[1] as AmountOp, v };
  }
  const range = new RegExp(`^(${NUM})-(${NUM})$`, 'i').exec(t);
  if (range) {
    const a = parseMajor(range[1], env.currency);
    const b = parseMajor(range[2], env.currency);
    if (a !== null && b !== null) return { neg, t: 'range', lo: Math.min(a, b), hi: Math.max(a, b) };
  }
  if (new RegExp(`^${NUM}$`, 'i').test(t)) {
    const v = parseMajor(t, env.currency);
    if (v !== null) return { neg, t: 'num', v, text: fold(t.replace(/,/g, '')) };
  }

  const kv = /^([a-z]+):(.*)$/i.exec(t);
  if (kv) {
    const key = KEY_ALIASES[kv[1].toLowerCase()];
    const value = unquote(kv[2]);
    if (key && value) {
      switch (key) {
        case 'cat': case 'acct': case 'mode': case 'source': case 'payee': case 'note':
          return { neg, t: 'field', key, v: fold(value) };
        case 'kind': case 'is':
          return { neg, t: 'is', v: fold(value) };
        case 'has':
          return { neg, t: 'has', v: fold(value) };
        case 'tag':
          return { neg, t: 'tag', v: fold(value) };
        case 'person':
          return { neg, t: 'person', v: fold(value) };
        case 'min': {
          const v = parseMajor(value, env.currency);
          if (v !== null) return { neg, t: 'amount', op: '>=', v };
          break;
        }
        case 'max': {
          const v = parseMajor(value, env.currency);
          if (v !== null) return { neg, t: 'amount', op: '<=', v };
          break;
        }
        case 'date': {
          const r = dateRange(value, env.today);
          if (r) return { neg, t: 'date', lo: r[0], hi: r[1] };
          break;
        }
        case 'after': {
          const r = dateRange(value, env.today);
          if (r) return { neg, t: 'after', lo: r[0] };
          break;
        }
        case 'before': {
          const r = dateRange(value, env.today);
          if (r) return { neg, t: 'before', lo: r[0] };
          break;
        }
      }
    }
  }
  return word();
}

export interface ParsedQuery {
  terms: Term[];
}

export function parseQuery(query: string, env: ParseEnv): ParsedQuery {
  return { terms: tokenize(query).map((raw) => parseRaw(raw, env)).filter((t) => !(t.t === 'text' && !t.v)) };
}

export const isEmptyQuery = (q: ParsedQuery) => q.terms.length === 0;

// ─── matching ───────────────────────────────────────────────────────────────

export interface SearchCtx {
  timeZone: string;
  currency: Currency;
  categories: ReadonlyMap<string, { name: string; parent_id: string | null; kind?: 'expense' | 'income' }>;
  accounts: ReadonlyMap<string, { name: string }>;
  modes: ReadonlyMap<string, { name: string }>;
  people: ReadonlyMap<string, { name: string }>;
  /** Person ids with a share in each transaction (the owner is not a person). */
  sharePeople?: ReadonlyMap<string, readonly string[]>;
  /** Transactions that have at least one receipt. */
  withReceipt?: ReadonlySet<string>;
  /** Precomputed local dates (the app's ledger has them); computed when missing. */
  dateOf?: ReadonlyMap<string, LocalDate>;
}

export interface IndexedTxn {
  txn: Transaction;
  date: LocalDate;
  /** Folded text of every searchable field. */
  hay: string;
  /** Folded payee + note + tags only (what a bare number is searched in). */
  text: string;
  tags: string[];
  people: string[];
  cats: string[];
  accts: string[];
  mode: string;
  payee: string;
  note: string;
  hasReceipt: boolean;
}

/** One pass over the transactions; reuse the index while the data and context are unchanged. */
export function buildIndex(txns: readonly Transaction[], ctx: SearchCtx): IndexedTxn[] {
  return txns.map((txn) => {
    const date = ctx.dateOf?.get(txn.id) ?? localDateOf(txn.occurred_at, ctx.timeZone);
    const cat = txn.category_id ? ctx.categories.get(txn.category_id) : undefined;
    const parent = cat?.parent_id ? ctx.categories.get(cat.parent_id) : undefined;
    const cats = [cat?.name, parent?.name].filter(Boolean).map((s) => fold(s));
    const accts = [txn.account_id, txn.to_account_id].map((id) => (id ? fold(ctx.accounts.get(id)?.name) : '')).filter(Boolean);
    const mode = txn.mode_id ? fold(ctx.modes.get(txn.mode_id)?.name) : '';
    const peopleIds = [...(ctx.sharePeople?.get(txn.id) ?? []), ...(txn.paid_by_person_id ? [txn.paid_by_person_id] : [])];
    const people = [...new Set(peopleIds)].map((id) => fold(ctx.people.get(id)?.name)).filter(Boolean);
    const tags = (txn.tags ?? []).map(fold);
    const payee = fold(txn.payee);
    const note = fold(txn.note);
    const text = [payee, note, ...tags].filter(Boolean).join(' ');
    const hay = [text, ...cats, ...accts, mode, ...people, txn.kind].filter(Boolean).join(' ');
    return { txn, date, hay, text, tags, people, cats, accts, mode, payee, note, hasReceipt: !!ctx.withReceipt?.has(txn.id) };
  });
}

function isRefund(t: Transaction, ctx: SearchCtx): boolean {
  // A refund is income filed under an expense category (needs `kind` on the category).
  if (t.kind !== 'income' || !t.category_id) return false;
  return ctx.categories.get(t.category_id)?.kind === 'expense';
}

function amountOf(t: Transaction): Minor {
  return Math.abs(t.amount_base);
}

function matchTerm(e: IndexedTxn, term: Term, ctx: SearchCtx): boolean {
  const t = e.txn;
  switch (term.t) {
    case 'text':
      return e.hay.includes(term.v);
    case 'amount': {
      const a = amountOf(t);
      switch (term.op) {
        case '>': return a > term.v;
        case '>=': return a >= term.v;
        case '<': return a < term.v;
        case '<=': return a <= term.v;
        case '=': return a === term.v || Math.abs(t.amount) === term.v;
      }
      return false;
    }
    case 'range': {
      const a = amountOf(t);
      return a >= term.lo && a <= term.hi;
    }
    case 'num':
      return amountOf(t) === term.v || Math.abs(t.amount) === term.v || e.text.includes(term.text);
    case 'tag':
      return e.tags.some((g) => g.startsWith(term.v));
    case 'person':
      return e.people.some((p) => p.includes(term.v)) || e.payee.includes(term.v);
    case 'field':
      switch (term.key) {
        case 'cat': return e.cats.some((c) => c.includes(term.v));
        case 'acct': return e.accts.some((a) => a.includes(term.v));
        case 'mode': return e.mode.includes(term.v);
        case 'source': return fold(t.source).includes(term.v);
        case 'payee': return e.payee.includes(term.v);
        case 'note': return e.note.includes(term.v);
      }
      return false;
    case 'is':
      switch (term.v) {
        case 'expense': case 'income': case 'transfer': case 'adjustment': return t.kind === term.v;
        case 'review': case 'inbox': return t.needs_review;
        case 'pending': return t.status === 'pending';
        case 'cleared': return t.status === 'cleared';
        case 'split': return t.my_share !== null && t.my_share !== t.amount;
        case 'excluded': return t.exclude_from_budget;
        case 'refund': return isRefund(t, ctx);
        case 'uncategorised': case 'uncategorized': case 'nocat': return (t.kind === 'expense' || t.kind === 'income') && !t.category_id;
      }
      return false;
    case 'has':
      switch (term.v) {
        case 'receipt': return e.hasReceipt;
        case 'note': return !!t.note;
        case 'tags': case 'tag': return (t.tags ?? []).length > 0;
        case 'payee': return !!t.payee;
      }
      return false;
    case 'date':
      return e.date >= term.lo && e.date <= term.hi;
    case 'after':
      return e.date >= term.lo;
    case 'before':
      return e.date < term.lo;
  }
}

/** Transactions matching every term, in their input order. An empty query matches everything. */
export function runQuery(index: readonly IndexedTxn[], parsed: ParsedQuery, ctx: SearchCtx): Transaction[] {
  const out: Transaction[] = [];
  for (const e of index) {
    let ok = true;
    for (const term of parsed.terms) {
      if (matchTerm(e, term, ctx) === term.neg) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(e.txn);
  }
  return out;
}

/** Convenience for one-off use (the connector, tests). The app keeps the index in a memo. */
export function searchTransactions(txns: readonly Transaction[], query: string, ctx: SearchCtx, today: LocalDate): Transaction[] {
  const parsed = parseQuery(query, { currency: ctx.currency, today });
  return runQuery(buildIndex(txns, ctx), parsed, ctx);
}

// ─── the day-grouped list ───────────────────────────────────────────────────

export interface DayGroup {
  date: LocalDate;
  txns: Transaction[];
  /** My share of spending that day (refunds net off; transfers and adjustments are not spending). */
  spent: Minor;
  income: Minor;
}

/**
 * Day groups for a list of transactions (newest first). Totals follow the ledger rules, so a day's
 * number agrees with the Home total: split expenses count my share, transfers never count, and
 * rows left out of the budget are not counted.
 */
export function groupByDay(
  txns: readonly Transaction[],
  dateOf: (t: Transaction) => LocalDate,
  lines: ReadonlyMap<string, TransactionLine[]>,
  isExpenseCategory: (id: string | null) => boolean,
): DayGroup[] {
  const groups = new Map<LocalDate, DayGroup>();
  for (const t of txns) {
    const date = dateOf(t);
    let g = groups.get(date);
    if (!g) {
      g = { date, txns: [], spent: 0, income: 0 };
      groups.set(date, g);
    }
    g.txns.push(t);
    if (t.exclude_from_budget) continue;
    for (const part of spendParts(t, lines.get(t.id), isExpenseCategory)) g.spent += part.amount;
    g.income += incomeOf(t, isExpenseCategory);
  }
  return [...groups.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Spending and income across a set of groups (the search result summary). */
export function totalsOf(groups: readonly DayGroup[]): { count: number; spent: Minor; income: Minor } {
  let count = 0;
  let spent = 0;
  let income = 0;
  for (const g of groups) {
    count += g.txns.length;
    spent += g.spent;
    income += g.income;
  }
  return { count, spent, income };
}
