// An in-memory stand-in for the Supabase project, for visual QA. It speaks just enough of
// PostgREST, GoTrue (auth), Storage, Realtime and the `api` Edge Function for the app's sync engine
// (src/data/sync.ts) to run unchanged, and it checks writes the way the real database does
// (types, CHECKs, uniques, foreign keys), so a bad write in the app shows up in QA as a rejected change.
//
// No network and no browser: harness.mjs wires `request()` and `attachSocket()` into Playwright, and
// tests/fixture.test.ts calls them directly.

import { createHash } from 'node:crypto';
import { buildGroupPage, buildPersonPage, isShareToken, shareLinkState } from '../../supabase/functions/_shared/core/sharepage.ts';
import { EMAIL, TABLES, USER_ID } from './fixture.mjs';

// ─── fake session ───────────────────────────────────────────────────────────

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

/** A signed-in owner whose session lasts a year, so supabase-js never tries to refresh it. */
export function session(nowMs, user = {}) {
  const exp = Math.floor(nowMs / 1000) + 365 * 86400;
  const owner = {
    id: USER_ID,
    aud: 'authenticated',
    role: 'authenticated',
    email: EMAIL,
    email_confirmed_at: new Date(nowMs - 86400_000).toISOString(),
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { display_name: user.display_name ?? 'Amish' },
    created_at: new Date(nowMs - 200 * 86400_000).toISOString(),
    updated_at: new Date(nowMs).toISOString(),
  };
  const access_token = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: USER_ID, role: 'authenticated', aud: 'authenticated', email: EMAIL, exp, iat: exp - 3600 })}.qa-signature`;
  return { access_token, token_type: 'bearer', expires_in: 365 * 86400, expires_at: exp, refresh_token: 'qa-refresh', user: owner };
}

// ─── schema knowledge (mirrors supabase/migrations/20261104000000_init.sql) ──

/** [table, column, referenced table, on delete]. Used to reject dangling ids and to cascade deletes. */
const FKS = [
  ['accounts', 'default_mode_id', 'payment_modes', 'null'],
  ['categories', 'parent_id', 'categories', 'cascade'],
  ['group_members', 'group_id', 'groups', 'cascade'],
  ['group_members', 'person_id', 'people', 'cascade'],
  ['payees', 'category_id', 'categories', 'null'],
  ['payees', 'mode_id', 'payment_modes', 'null'],
  ['payees', 'account_id', 'accounts', 'null'],
  ['goals', 'account_id', 'accounts', 'null'],
  ['loans', 'account_id', 'accounts', 'null'],
  ['recurrings', 'account_id', 'accounts', 'null'],
  ['recurrings', 'to_account_id', 'accounts', 'null'],
  ['recurrings', 'category_id', 'categories', 'null'],
  ['recurrings', 'payee_id', 'payees', 'null'],
  ['recurrings', 'mode_id', 'payment_modes', 'null'],
  ['recurrings', 'loan_id', 'loans', 'null'],
  ['transactions', 'account_id', 'accounts', 'null'],
  ['transactions', 'to_account_id', 'accounts', 'null'],
  ['transactions', 'category_id', 'categories', 'null'],
  ['transactions', 'payee_id', 'payees', 'null'],
  ['transactions', 'mode_id', 'payment_modes', 'null'],
  ['transactions', 'recurring_id', 'recurrings', 'null'],
  ['transactions', 'goal_id', 'goals', 'null'],
  ['transactions', 'group_id', 'groups', 'null'],
  ['transactions', 'paid_by_person_id', 'people', 'null'],
  ['transaction_lines', 'transaction_id', 'transactions', 'cascade'],
  ['transaction_lines', 'category_id', 'categories', 'null'],
  ['shares', 'transaction_id', 'transactions', 'cascade'],
  ['shares', 'person_id', 'people', 'cascade'],
  ['settlements', 'from_person_id', 'people', 'cascade'],
  ['settlements', 'to_person_id', 'people', 'cascade'],
  ['settlements', 'account_id', 'accounts', 'null'],
  ['settlements', 'mode_id', 'payment_modes', 'null'],
  ['settlements', 'group_id', 'groups', 'null'],
  ['budgets', 'category_id', 'categories', 'cascade'],
  ['budget_overrides', 'budget_id', 'budgets', 'cascade'],
  ['goal_moves', 'goal_id', 'goals', 'cascade'],
  ['goal_moves', 'transaction_id', 'transactions', 'cascade'],
  ['templates', 'category_id', 'categories', 'null'],
  ['templates', 'account_id', 'accounts', 'null'],
  ['templates', 'to_account_id', 'accounts', 'null'],
  ['templates', 'mode_id', 'payment_modes', 'null'],
  ['attachments', 'transaction_id', 'transactions', 'cascade'],
  ['share_links', 'person_id', 'people', 'cascade'],
  ['share_links', 'group_id', 'groups', 'cascade'],
];

/** bigint columns: a float here is a bug (money is integer paise), and Postgres would refuse it. */
const BIGINT = {
  accounts: ['opening_balance', 'credit_limit'],
  transactions: ['amount', 'amount_base', 'to_amount', 'my_share'],
  transaction_lines: ['amount'],
  shares: ['amount'],
  settlements: ['amount'],
  budgets: ['amount'],
  budget_overrides: ['amount'],
  goals: ['target', 'starting_amount'],
  goal_moves: ['amount'],
  recurrings: ['amount'],
  loans: ['principal', 'emi'],
  templates: ['amount'],
  net_worth_snapshots: ['assets', 'liabilities'],
};

/** Columns that must not be null. */
const NOT_NULL = {
  accounts: ['name', 'type', 'currency', 'opening_balance', 'opening_date'],
  categories: ['name', 'kind'],
  people: ['name'],
  groups: ['name'],
  payees: ['name', 'match_key'],
  transactions: ['kind', 'amount', 'amount_base', 'occurred_at'],
  transaction_lines: ['transaction_id', 'amount'],
  shares: ['transaction_id', 'amount'],
  settlements: ['kind', 'amount'],
  budgets: ['amount', 'starts_on'],
  budget_overrides: ['budget_id', 'period_start', 'amount'],
  goals: ['name', 'target'],
  goal_moves: ['goal_id', 'amount'],
  recurrings: ['kind', 'name', 'amount', 'freq', 'anchor_date', 'next_due'],
  loans: ['name', 'principal', 'start_date', 'tenure_months'],
  rules: ['name'],
  templates: ['name'],
  attachments: ['transaction_id', 'path', 'mime', 'size'],
  insights: ['title', 'content'],
  share_links: ['kind', 'token'],
  payment_modes: ['key', 'name'],
  group_members: ['group_id', 'person_id'],
};

const UPI = /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/;
const oneOf = (list) => (v) => v == null || list.includes(v);
const len = (lo, hi) => (v) => v == null || (typeof v === 'string' && v.length >= lo && v.length <= hi);

/** Per-column checks: [column, test, description]. */
const COLUMN_CHECKS = {
  accounts: [
    ['type', oneOf(['cash', 'bank', 'credit_card', 'wallet', 'upi_lite', 'loan', 'investment', 'asset', 'liability']), 'type'],
    ['last4', (v) => v == null || /^[0-9]{4}$/.test(v), 'last4'],
    ['statement_day', (v) => v == null || (v >= 1 && v <= 31), 'statement_day'],
    ['due_day', (v) => v == null || (v >= 1 && v <= 31), 'due_day'],
    ['credit_limit', (v) => v == null || v >= 0, 'credit_limit'],
    ['name', len(1, 60), 'name'],
  ],
  payment_modes: [['key', oneOf(['upi', 'cash', 'debit_card', 'credit_card', 'net_banking', 'wallet', 'auto_debit', 'cheque', 'custom']), 'key']],
  categories: [['kind', oneOf(['expense', 'income']), 'kind'], ['budget_type', oneOf(['fixed', 'flexible', 'non_monthly']), 'budget_type'], ['name', len(1, 40), 'name']],
  people: [['upi_id', (v) => v == null || UPI.test(v), 'upi_id'], ['phone', (v) => v == null || /^\+?[0-9 ()-]{6,20}$/.test(v), 'phone'], ['name', len(1, 60), 'name']],
  groups: [['kind', oneOf(['trip', 'home', 'event', 'other']), 'kind']],
  payees: [['match_key', len(1, 80), 'match_key'], ['name', len(1, 80), 'name']],
  transactions: [
    ['kind', oneOf(['expense', 'income', 'transfer', 'adjustment']), 'kind'],
    ['status', oneOf(['cleared', 'pending']), 'status'],
    ['source', oneOf(['manual', 'shortcut', 'sms', 'import', 'claude', 'recurring']), 'source'],
    ['fx_rate', (v) => v == null || v > 0, 'fx_rate'],
    ['to_amount', (v) => v == null || v > 0, 'to_amount'],
    ['my_share', (v) => v == null || v >= 0, 'my_share'],
    ['note', (v) => v == null || v.length <= 500, 'note'],
    ['payee', (v) => v == null || v.length <= 80, 'payee'],
  ],
  transaction_lines: [['amount', (v) => v > 0, 'amount']],
  shares: [['amount', (v) => v >= 0, 'amount']],
  settlements: [['kind', oneOf(['settle', 'lend', 'borrow']), 'kind'], ['amount', (v) => v > 0, 'amount']],
  budgets: [['amount', (v) => v >= 0, 'amount']],
  budget_overrides: [['amount', (v) => v >= 0, 'amount']],
  goals: [['target', (v) => v > 0, 'target']],
  goal_moves: [['amount', (v) => v !== 0, 'amount']],
  loans: [['principal', (v) => v > 0, 'principal'], ['tenure_months', (v) => v >= 1 && v <= 600, 'tenure_months'], ['direction', oneOf(['borrowed', 'lent']), 'direction']],
  recurrings: [
    ['kind', oneOf(['bill', 'subscription', 'income', 'emi', 'sip', 'transfer']), 'kind'], ['amount', (v) => v > 0, 'amount'],
    ['freq', oneOf(['daily', 'weekly', 'monthly', 'yearly']), 'freq'], ['interval', (v) => v == null || (v >= 1 && v <= 365), 'interval'],
    ['day_rule', oneOf(['same', 'last']), 'day_rule'], ['status', oneOf(['active', 'paused', 'cancelled']), 'status'],
    ['remind_days', (v) => v == null || (v >= 0 && v <= 30), 'remind_days'],
  ],
  rules: [['match', oneOf(['all', 'any']), 'match']],
  templates: [['kind', oneOf(['expense', 'income', 'transfer']), 'kind'], ['amount', (v) => v == null || v > 0, 'amount']],
  attachments: [['mime', oneOf(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']), 'mime'], ['size', (v) => v > 0 && v <= 8388608, 'size']],
  insights: [['kind', oneOf(['monthly_review', 'note']), 'kind'], ['content', (v) => v == null || v.length <= 60000, 'content']],
  share_links: [['kind', oneOf(['person', 'group']), 'kind'], ['token', (v) => /^[A-Za-z0-9_-]{16,64}$/.test(v ?? ''), 'token']],
  profiles: [
    ['upi_id', (v) => v == null || UPI.test(v), 'upi_id'], ['month_start_day', (v) => v == null || (v >= 1 && v <= 28), 'month_start_day'],
    ['number_format', oneOf(['indian', 'international']), 'number_format'], ['week_start', (v) => v == null || (v >= 0 && v <= 6), 'week_start'],
  ],
};

/** Whole-row CHECKs from the migration. Return an error message, or null when fine. */
const ROW_CHECKS = {
  transactions: (r) => {
    if (r.kind !== 'adjustment' && !(r.amount > 0)) return 'transactions_check';
    if (r.amount === 0) return 'transactions_check1';
    if (r.kind === 'transfer' && !r.to_account_id) return 'transactions_check2';
    if (r.my_share != null && r.my_share > Math.abs(r.amount)) return 'transactions_check3';
    return null;
  },
  settlements: (r) => (r.from_person_id === r.to_person_id ? 'settlements_check' : null),
  groups: (r) => (r.ends_on && r.starts_on && r.ends_on < r.starts_on ? 'groups_check' : null),
  categories: (r) => (r.parent_id && r.parent_id === r.id ? 'categories_check' : null),
  share_links: (r) => ((r.kind === 'person' && r.person_id) || (r.kind === 'group' && r.group_id) ? null : 'share_links_check'),
};

/** Unique indexes. `live` ones ignore soft-deleted rows. */
const UNIQUES = [
  { table: 'transactions', name: 'transactions_dedupe', key: (r) => (r.dedupe_key == null ? null : [r.dedupe_key]), live: true },
  { table: 'payees', name: 'payees_unique', key: (r) => [r.match_key], live: true },
  { table: 'budgets', name: 'budgets_unique', key: (r) => [r.category_id ?? 'overall'], live: true },
  { table: 'budget_overrides', name: 'budget_overrides_unique', key: (r) => [r.budget_id, r.period_start], live: true },
  { table: 'group_members', name: 'group_members_unique', key: (r) => [r.group_id, r.person_id], live: true },
  { table: 'share_links', name: 'share_links_token_key', key: (r) => [r.token], live: false },
  { table: 'net_worth_snapshots', name: 'net_worth_snapshots_user_id_day_key', key: (r) => [r.day], live: false },
];

const KNOWN = new Set([...TABLES, 'profiles', 'push_subscriptions', 'access_tokens', 'fx_rates']);
const WRITABLE_PROFILE_ONLY_UPDATE = new Set(['profiles']);
const READ_ONLY_TABLES = new Set(['net_worth_snapshots', 'fx_rates']);

class PgError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ─── PostgREST filters ──────────────────────────────────────────────────────

const ISO = /^\d{4}-\d\d-\d\dT/;

/** Compares a stored value with a filter string, the way Postgres would for that column's type. */
function compare(a, b) {
  if (a == null) return null;
  if (typeof a === 'number') return a - Number(b);
  if (typeof a === 'boolean') return String(a) === b ? 0 : 1;
  if (typeof a === 'string' && ISO.test(a) && ISO.test(b)) return Date.parse(a) - Date.parse(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseList(text) {
  const inner = text.replace(/^[({]|[)}]$/g, '');
  return inner.split(',').map((v) => v.trim().replace(/^"|"$/g, ''));
}

/** `op.value` (for example "gte.2026-11-01T00:00:00Z") into a row test. */
function operator(col, expr) {
  let negate = false;
  let rest = expr;
  if (rest.startsWith('not.')) {
    negate = true;
    rest = rest.slice(4);
  }
  const dot = rest.indexOf('.');
  const op = dot < 0 ? rest : rest.slice(0, dot);
  const val = dot < 0 ? '' : rest.slice(dot + 1);
  let test;
  switch (op) {
    case 'eq': test = (r) => compare(r[col], val) === 0 || (r[col] != null && String(r[col]) === val); break;
    case 'neq': test = (r) => !(r[col] != null && (compare(r[col], val) === 0 || String(r[col]) === val)); break;
    case 'gt': test = (r) => compare(r[col], val) > 0; break;
    case 'gte': test = (r) => compare(r[col], val) >= 0; break;
    case 'lt': test = (r) => compare(r[col], val) < 0; break;
    case 'lte': test = (r) => compare(r[col], val) <= 0; break;
    case 'is': test = (r) => (val === 'null' ? r[col] == null : String(r[col]) === val); break;
    case 'in': {
      const list = parseList(val);
      test = (r) => r[col] != null && list.includes(String(r[col]));
      break;
    }
    case 'like':
    case 'ilike': {
      const re = new RegExp(`^${val.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*|%/g, '.*')}$`, op === 'ilike' ? 'i' : '');
      test = (r) => typeof r[col] === 'string' && re.test(r[col]);
      break;
    }
    case 'cs': {
      const want = parseList(val);
      test = (r) => Array.isArray(r[col]) && want.every((w) => r[col].map(String).includes(w));
      break;
    }
    case 'ov': {
      const want = parseList(val);
      test = (r) => Array.isArray(r[col]) && want.some((w) => r[col].map(String).includes(w));
      break;
    }
    default: throw new PgError(400, 'PGRST100', `Unsupported filter operator "${op}"`);
  }
  return negate ? (r) => !test(r) : test;
}

/** Splits "a.eq.1,b.in.(1,2)" at top-level commas only. */
function splitTop(text) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(' || ch === '{') depth++;
    if (ch === ')' || ch === '}') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function logical(kind, body) {
  const parts = splitTop(body.replace(/^\(|\)$/g, '')).map((p) => {
    const m = /^(or|and)=?\((.*)\)$/.exec(p) ?? /^(or|and)\.\((.*)\)$/.exec(p);
    if (m) return logical(m[1], `(${m[2]})`);
    const dot = p.indexOf('.');
    return operator(p.slice(0, dot), p.slice(dot + 1));
  });
  return kind === 'or' ? (r) => parts.some((f) => f(r)) : (r) => parts.every((f) => f(r));
}

const RESERVED = new Set(['select', 'order', 'offset', 'limit', 'on_conflict', 'columns']);

function filtersOf(params) {
  const tests = [];
  for (const [key, value] of params) {
    if (RESERVED.has(key)) continue;
    if (key === 'or' || key === 'and') tests.push(logical(key, value));
    else tests.push(operator(key, value));
  }
  return (row) => tests.every((t) => t(row));
}

function orderOf(params) {
  const raw = params.get('order');
  if (!raw) return null;
  const specs = raw.split(',').map((s) => {
    const [col, ...mods] = s.split('.');
    return { col, desc: mods.includes('desc'), nullsFirst: mods.includes('nullsfirst') };
  });
  return (a, b) => {
    for (const { col, desc, nullsFirst } of specs) {
      const x = a[col];
      const y = b[col];
      if (x == null && y == null) continue;
      if (x == null) return nullsFirst || (desc && !specs.some((s) => s.nullsFirst === false)) ? -1 : 1;
      if (y == null) return nullsFirst || desc ? 1 : -1;
      const c = typeof x === 'number' ? x - y : ISO.test(String(x)) && ISO.test(String(y)) ? Date.parse(x) - Date.parse(y) : x < y ? -1 : x > y ? 1 : 0;
      if (c) return desc ? -c : c;
    }
    return 0;
  };
}

function project(row, select) {
  if (!select || select === '*') return row;
  const cols = splitTop(select).map((c) => c.trim()).filter((c) => c && !c.includes('('));
  if (!cols.length || cols.includes('*')) return row;
  return Object.fromEntries(cols.map((c) => [c, row[c]]));
}

// ─── the backend ────────────────────────────────────────────────────────────

const PLACEHOLDER_RECEIPT = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">
<rect width="1080" height="1440" fill="#e9ebe8"/><rect x="150" y="90" width="780" height="1260" rx="16" fill="#fbfbf9" stroke="#c9cdc6" stroke-width="6"/>
<g fill="none" stroke="#3b3f46" stroke-width="10" stroke-linecap="round"><path d="M260 220h420M260 300h300"/><path d="M260 480h560M260 560h560M260 640h560M260 720h400"/><path d="M260 960h560" stroke-dasharray="4 24"/><path d="M260 1060h200M620 1060h200"/></g></svg>`;

/**
 * @param {object} fixture  the result of buildFixture()
 * @param {object} opts     nowMs; owner 'yes'|'no'|'offline'; signIn 'ok'|'fail'; latency (ms); restDown
 */
export function createBackend(fixture, opts = {}) {
  const nowMs = opts.nowMs ?? fixture.now.ms;
  const startedAt = Date.now();
  /** The server clock: the fixture's "now", then running forward, so new updated_at values always sort last. */
  const serverNow = () => new Date(nowMs + (Date.now() - startedAt)).toISOString();

  const db = { profiles: [structuredClone(fixture.profile)], push_subscriptions: [], access_tokens: [], fx_rates: [] };
  for (const t of TABLES) db[t] = structuredClone(fixture.rows[t] ?? []);
  const blobs = new Map();
  const log = [];
  const state = { restDown: Boolean(opts.restDown), owner: opts.owner ?? 'yes', signIn: opts.signIn ?? 'ok', latency: opts.latency ?? 0 };
  /** Extra Edge Function routes: backend.routes.share = (req) => ({ status, body }). Used by later features. */
  const routes = {};
  const sockets = new Set();

  const reply = (status, body, headers = {}) => ({
    status,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? '' : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  const errorBody = (e) => reply(e.status, { code: e.code, details: e.details, hint: null, message: e.message });

  // ── validation ──────────────────────────────────────────────────────────
  function exists(table, id) {
    return db[table].some((r) => r.id === id);
  }

  function validate(table, row, existing) {
    for (const col of NOT_NULL[table] ?? []) {
      if (row[col] == null) throw new PgError(400, '23502', `null value in column "${col}" of relation "${table}" violates not-null constraint`);
    }
    for (const col of BIGINT[table] ?? []) {
      if (row[col] != null && !Number.isInteger(Number(row[col]))) {
        throw new PgError(400, '22P02', `invalid input syntax for type bigint: "${row[col]}"`, `Column "${col}" holds money, which must be a whole number of paise.`);
      }
    }
    for (const [col, test, label] of COLUMN_CHECKS[table] ?? []) {
      if (!test(row[col])) throw new PgError(400, '23514', `new row for relation "${table}" violates check constraint "${table}_${label}_check"`);
    }
    const whole = ROW_CHECKS[table]?.(row);
    if (whole) throw new PgError(400, '23514', `new row for relation "${table}" violates check constraint "${whole}"`);
    for (const [t, col, ref] of FKS) {
      if (t === table && row[col] != null && !exists(ref, row[col])) {
        throw new PgError(409, '23503', `insert or update on table "${table}" violates foreign key constraint "${table}_${col}_fkey"`, `Key (${col})=(${row[col]}) is not present in table "${ref}".`);
      }
    }
    for (const u of UNIQUES) {
      if (u.table !== table) continue;
      const k = u.key(row);
      if (!k || (u.live && row.deleted_at)) continue;
      const clash = db[table].some((r) => r.id !== row.id && r !== existing && !(u.live && r.deleted_at) && u.key(r) && u.key(r).join('|') === k.join('|'));
      if (clash) throw new PgError(409, '23505', `duplicate key value violates unique constraint "${u.name}"`, `Key (${k.join(', ')}) already exists.`);
    }
  }

  /** What Postgres does for a hard DELETE: cascade to dependent rows, null out soft references. */
  function removeRows(table, ids) {
    if (!ids.size) return;
    db[table] = db[table].filter((r) => !ids.has(r.id));
    for (const [t, col, ref, action] of FKS) {
      if (ref !== table) continue;
      if (action === 'cascade') {
        const gone = new Set(db[t].filter((r) => ids.has(r[col])).map((r) => r.id));
        removeRows(t, gone);
      } else {
        for (const r of db[t]) if (ids.has(r[col])) r[col] = null;
      }
    }
  }

  // ── PostgREST ───────────────────────────────────────────────────────────
  function rest(method, table, url, headers, bodyText) {
    if (state.restDown) return reply(503, { message: 'Service unavailable' });
    if (!KNOWN.has(table)) return errorBody(new PgError(404, '42P01', `relation "public.${table}" does not exist`));
    const prefer = headers['prefer'] ?? '';
    const wantRep = prefer.includes('return=representation');
    const params = url.searchParams;
    const rowsOf = db[table];

    try {
      if (method === 'GET' || method === 'HEAD') {
        const match = filtersOf(params);
        let list = rowsOf.filter(match);
        const order = orderOf(params);
        if (order) list = list.slice().sort(order);
        const total = list.length;
        const range = /^(\d+)-(\d+)$/.exec(headers['range'] ?? '');
        const offset = Number(params.get('offset') ?? (range ? range[1] : 0));
        const limitParam = params.get('limit') ?? (range ? String(Number(range[2]) - Number(range[1]) + 1) : null);
        list = list.slice(offset, limitParam != null ? offset + Number(limitParam) : undefined);
        const wantsCount = /count=(exact|planned|estimated)/.test(prefer);
        const contentRange = `${list.length ? `${offset}-${offset + list.length - 1}` : '*'}/${wantsCount ? total : '*'}`;
        const picked = list.map((r) => project(r, params.get('select')));
        const rangeHeaders = { 'content-range': contentRange };
        if (method === 'HEAD') return reply(200, undefined, rangeHeaders);
        if ((headers['accept'] ?? '').includes('vnd.pgrst.object')) {
          return picked.length === 1
            ? reply(200, picked[0], rangeHeaders)
            : errorBody(new PgError(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned', `The result contains ${picked.length} rows`));
        }
        return reply(200, picked, rangeHeaders);
      }

      if (READ_ONLY_TABLES.has(table)) return errorBody(new PgError(403, '42501', `permission denied for table ${table}`));

      if (method === 'POST') {
        if (WRITABLE_PROFILE_ONLY_UPDATE.has(table)) return errorBody(new PgError(403, '42501', `permission denied for table ${table}`));
        const body = JSON.parse(bodyText || '[]');
        const incoming = Array.isArray(body) ? body : [body];
        const upsert = /resolution=(merge|ignore)-duplicates/.test(prefer);
        const ignore = prefer.includes('resolution=ignore-duplicates');
        const conflictCols = (params.get('on_conflict') ?? 'id').split(',');
        const out = [];
        for (const raw of incoming) {
          if (raw.user_id && raw.user_id !== USER_ID) throw new PgError(403, '42501', `new row violates row-level security policy for table "${table}"`);
          const at = rowsOf.findIndex((r) => conflictCols.every((c) => r[c] === raw[c] && raw[c] !== undefined));
          if (at >= 0 && !upsert) throw new PgError(409, '23505', `duplicate key value violates unique constraint "${table}_pkey"`);
          if (at >= 0 && ignore) continue;
          const stamp = serverNow();
          const full = at >= 0
            ? { ...rowsOf[at], ...raw, updated_at: stamp }
            : { id: crypto.randomUUID(), user_id: USER_ID, created_at: stamp, updated_at: stamp, deleted_at: null, ...raw };
          validate(table, full, at >= 0 ? rowsOf[at] : null);
          if (at >= 0) rowsOf[at] = full;
          else rowsOf.push(full);
          out.push(full);
        }
        return wantRep ? reply(201, out) : reply(201, undefined);
      }

      if (method === 'PATCH') {
        const patch = JSON.parse(bodyText || '{}');
        if ('id' in patch || 'user_id' in patch) {
          if (patch.user_id && patch.user_id !== USER_ID) throw new PgError(403, '42501', `new row violates row-level security policy for table "${table}"`);
        }
        const match = filtersOf(params);
        const out = [];
        for (let i = 0; i < rowsOf.length; i++) {
          if (!match(rowsOf[i])) continue;
          const next = { ...rowsOf[i], ...patch, updated_at: serverNow() };
          validate(table, next, rowsOf[i]);
          rowsOf[i] = next;
          out.push(next);
        }
        return wantRep ? reply(200, out) : reply(204, undefined);
      }

      if (method === 'DELETE') {
        const match = filtersOf(params);
        const ids = new Set(rowsOf.filter(match).map((r) => r.id));
        const gone = rowsOf.filter((r) => ids.has(r.id));
        if (table === 'profiles') return errorBody(new PgError(403, '42501', 'permission denied for table profiles'));
        removeRows(table, ids);
        return wantRep ? reply(200, gone) : reply(204, undefined);
      }
      return reply(405, { message: 'Method not allowed' });
    } catch (e) {
      if (e instanceof PgError) return errorBody(e);
      if (e instanceof SyntaxError) return errorBody(new PgError(400, 'PGRST102', 'Invalid JSON body'));
      throw e;
    }
  }

  // ── Edge Function `api` ─────────────────────────────────────────────────
  function api(sub, method, bodyText) {
    const route = sub.split('/').filter(Boolean)[0] ?? '';
    if (routes[route]) return routes[route]({ method, sub, body: bodyText });
    if (route === 'account') {
      if (state.owner === 'offline') return { abort: true };
      if (method === 'GET') return reply(200, { ownerExists: state.owner !== 'no' });
      let body = {};
      try { body = JSON.parse(bodyText || '{}'); } catch { /* an empty body is fine */ }
      if (body.scope === 'data' || body.scope === 'account') {
        if (body.confirm !== 'DELETE') return reply(400, { error: 'Send confirm: "DELETE" to go ahead.' });
        for (const t of TABLES) db[t] = [];
        return reply(200, { ok: true, scope: body.scope, receipts: 0 });
      }
      return reply(200, { ok: true });
    }
    if (route === 'push') {
      if (method === 'GET') return reply(200, { publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' });
      return reply(200, { ok: true, sent: 1 });
    }
    if (route === 'share') {
      if (method !== 'GET') return reply(405, { error: 'Method not allowed' });
      const parts = sub.split('/').filter(Boolean);
      const token = parts[1] ?? '';
      const now = new Date(nowMs);
      if (parts.length !== 2 || !isShareToken(token)) return reply(404, { error: 'This link is not active.' });
      const link = db.share_links.find((l) => l.token === token && !l.deleted_at);
      if (!link || shareLinkState(link, now) !== 'active') return reply(404, { error: 'This link is not active.' });
      const profile = db.profiles[0] ?? fixture.profile;
      const live = (t) => db[t].filter((r) => !r.deleted_at);
      let payload;
      if (link.kind === 'person' && link.person_id) {
        const person = live('people').find((p) => p.id === link.person_id);
        if (!person) return reply(404, { error: 'This link is not active.' });
        const shares = live('shares').filter((s) => s.person_id === person.id);
        const txnIds = new Set(shares.map((s) => s.transaction_id));
        const txns = live('transactions').filter((t) => txnIds.has(t.id) || t.paid_by_person_id === person.id);
        const settlements = live('settlements').filter((s) => s.from_person_id === person.id || s.to_person_id === person.id);
        payload = buildPersonPage({ person, profile, txns, shares, settlements, now, expires_at: link.expires_at });
      } else if (link.kind === 'group' && link.group_id) {
        const group = live('groups').find((g) => g.id === link.group_id);
        if (!group) return reply(404, { error: 'This link is not active.' });
        const memberIds = new Set(live('group_members').filter((m) => m.group_id === group.id).map((m) => m.person_id));
        const members = live('people').filter((p) => memberIds.has(p.id));
        const txns = live('transactions').filter((t) => t.group_id === group.id);
        const txnIds = new Set(txns.map((t) => t.id));
        const shares = live('shares').filter((s) => txnIds.has(s.transaction_id));
        const settlements = live('settlements').filter((s) => s.group_id === group.id);
        payload = buildGroupPage({ group, members, profile, txns, shares, settlements, now, expires_at: link.expires_at });
      } else {
        return reply(404, { error: 'This link is not active.' });
      }
      link.view_count = (Number(link.view_count) || 0) + 1;
      link.last_viewed_at = now.toISOString();
      return reply(200, payload);
    }
    if (['mcp', 'capture'].includes(route)) return reply(404, { error: 'Not available yet' });
    return reply(404, { service: 'money-follows', routes: ['account', 'push', 'share', 'tick'] });
  }

  // ── Storage (the private receipts bucket) ───────────────────────────────
  function storage(method, rest, headers, bodyBuffer) {
    const serve = (key) => {
      const blob = blobs.get(key);
      return blob ? reply(200, blob.body, { 'content-type': blob.type }) : reply(200, PLACEHOLDER_RECEIPT, { 'content-type': 'image/svg+xml' });
    };
    if (rest.startsWith('sign/')) {
      const target = rest.slice('sign/'.length);
      if (method === 'GET') return serve(target);
      let body = {};
      try { body = JSON.parse(bodyBuffer?.toString() || '{}'); } catch { /* ignore */ }
      if (Array.isArray(body.paths)) return reply(200, body.paths.map((p) => ({ path: p, error: null, signedURL: `/object/sign/${target}/${p}?token=qa` })));
      return reply(200, { signedURL: `/object/sign/${target}?token=qa` });
    }
    if (rest.startsWith('authenticated/')) return serve(rest.slice('authenticated/'.length));
    if (method === 'POST' || method === 'PUT') {
      blobs.set(rest, { body: bodyBuffer ?? Buffer.alloc(0), type: headers['content-type'] || 'application/octet-stream' });
      return reply(200, { Id: crypto.randomUUID(), Key: rest });
    }
    if (method === 'DELETE') {
      let body = {};
      try { body = JSON.parse(bodyBuffer?.toString() || '{}'); } catch { /* ignore */ }
      const bucket = rest.split('/')[0];
      const removed = [];
      for (const p of body.prefixes ?? []) if (blobs.delete(`${bucket}/${p}`)) removed.push({ name: p });
      return reply(200, removed);
    }
    if (method === 'GET' || method === 'HEAD') return serve(rest);
    return reply(404, { message: 'Not found' });
  }

  /**
   * Answers one request. `url` is a URL whose path starts with /__mock.
   * Returns { status, headers, body }, or { abort: true } to simulate being offline.
   */
  async function request({ method, url, headers = {}, body = '', bodyBuffer = null }) {
    const u = typeof url === 'string' ? new URL(url) : url;
    const path = decodeURIComponent(u.pathname.replace(/^\/__mock/, ''));
    log.push(`${method} ${path}${u.search}`);
    if (state.latency) await new Promise((r) => setTimeout(r, state.latency));
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

    if (path.startsWith('/functions/v1/api')) return api(path.slice('/functions/v1/api'.length), method, body);
    if (path.startsWith('/storage/v1/object/')) return storage(method, path.slice('/storage/v1/object/'.length), h, bodyBuffer ?? Buffer.from(body));
    if (path.startsWith('/auth/v1/')) {
      const sub = path.slice('/auth/v1'.length);
      if (sub === '/token') {
        if (u.searchParams.get('grant_type') === 'password' && state.signIn === 'fail') {
          return reply(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        }
        return reply(200, session(nowMs, fixture.user));
      }
      if (sub === '/user') return reply(200, session(nowMs, fixture.user).user);
      if (sub === '/logout') return reply(204, undefined);
      return reply(404, {});
    }
    if (path.startsWith('/rest/v1/rpc/')) return reply(404, { code: 'PGRST202', message: 'No such function in the QA mock' });
    if (path.startsWith('/rest/v1/')) return rest(method, path.slice('/rest/v1/'.length), u, h, body);
    return reply(404, {});
  }

  // ── Realtime (Phoenix channels) ─────────────────────────────────────────
  /** Joins succeed and heartbeats are answered, so the app shows "live"; backend.emit() pushes changes. */
  function attachSocket(ws) {
    const sock = { ws, joins: new Map() };
    sockets.add(sock);
    ws.onClose?.(() => sockets.delete(sock));
    ws.onMessage((raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      const array = Array.isArray(msg);
      const [joinRef, ref, topic, event, payload] = array ? msg : [msg.join_ref, msg.ref, msg.topic, msg.event, msg.payload];
      const send = (evt, body) => ws.send(JSON.stringify(array ? [joinRef, ref, topic, evt, body] : { topic, event: evt, payload: body, ref, join_ref: joinRef }));
      if (event === 'phx_join') {
        const changes = (payload?.config?.postgres_changes ?? []).map((b, i) => ({ ...b, id: i + 1 }));
        sock.joins.set(topic, { array, joinRef, changes });
        send('phx_reply', { status: 'ok', response: { postgres_changes: changes } });
      } else if (event === 'heartbeat' || event === 'access_token' || event === 'phx_leave') {
        send('phx_reply', { status: 'ok', response: {} });
      }
    });
  }

  /** Tells every joined app a row changed, the way Supabase Realtime does after a write elsewhere. */
  function emit(table, type, record, old = {}) {
    for (const { ws, joins } of sockets) {
      for (const [topic, join] of joins) {
        const ids = join.changes
          .filter((c) => c.table === table && (c.event === type || c.event === '*') && (!c.filter || matchesFilter(c.filter, type === 'DELETE' ? old : record)))
          .map((c) => c.id);
        if (!ids.length) continue;
        const data = { schema: 'public', table, commit_timestamp: serverNow(), type, columns: [], record: type === 'DELETE' ? {} : record, old_record: type === 'INSERT' ? {} : old, errors: null };
        const payload = { ids, data };
        ws.send(JSON.stringify(join.array ? [join.joinRef, null, topic, 'postgres_changes', payload] : { topic, event: 'postgres_changes', payload, ref: null, join_ref: join.joinRef }));
      }
    }
  }
  function matchesFilter(filter, row) {
    const dot = filter.indexOf('=');
    return operator(filter.slice(0, dot), filter.slice(dot + 1))(row);
  }

  /** Simulates an edit made on another device: changes the row, then pushes it to the app over Realtime. */
  function remoteEdit(table, id, patch) {
    const rows = db[table];
    const at = rows.findIndex((r) => r.id === id);
    if (at < 0) throw new Error(`No ${table} row ${id}`);
    const old = rows[at];
    rows[at] = { ...old, ...patch, updated_at: serverNow() };
    emit(table, 'UPDATE', rows[at], { id });
    return rows[at];
  }
  function remoteInsert(table, row) {
    const stamp = serverNow();
    const full = { id: crypto.randomUUID(), user_id: USER_ID, created_at: stamp, updated_at: stamp, deleted_at: null, ...row };
    db[table].push(full);
    emit(table, 'INSERT', full);
    return full;
  }

  return { db, log, blobs, state, routes, request, attachSocket, emit, remoteEdit, remoteInsert, serverNow, fixture };
}

/** For logs and the README: a short fingerprint of a fixture, so two runs can be compared at a glance. */
export function fingerprint(fixture) {
  return createHash('sha1').update(JSON.stringify(fixture.rows)).digest('hex').slice(0, 10);
}
