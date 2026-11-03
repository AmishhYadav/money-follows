// Fake money for visual QA. Nothing here ever reaches Supabase: mock.mjs serves these rows.
//
//   buildFixture({ today, variant })  ->  { user, profile, rows, now, variant }
//
// - `today` is a local date in Asia/Kolkata ("2026-11-04") or a wall clock ("2026-11-04T14:30").
//   Left out, it is the real current time, so the preview always looks current. Every date in the
//   data is relative to it (rent due in 2 days, a trial ending in 3 days, last month's Goa trip).
// - `variant`: 'student' (about 6 months of a realistic Indian college student's money),
//   'stress' (about 10,000 transactions over 3 years, same entities) or 'empty' (a fresh,
//   un-onboarded account, to preview Welcome and Setup).
// - Deterministic: each day's events come from a PRNG seeded by that calendar day, so a given
//   day looks the same on every run and yesterday's rows never change when today moves on.
// - Every row has exactly the fields of its type in supabase/functions/_shared/core/types.ts.
//   Money is integer paise. tests/fixture.test.ts checks all of this.

import { createHash } from 'node:crypto';
import { DEFAULT_CATEGORIES, DEFAULT_MODES } from '../../supabase/functions/_shared/core/defaults.ts';
import { addDays, addMonths, clock, daysInMonth, diffDays, minutes, startOfMonth, weekdayOf, ymd, zonedNow, zonedToUtc } from '../../supabase/functions/_shared/core/dates.ts';
import { payeeKey } from '../../supabase/functions/_shared/core/text.ts';
import { accountBalances, linesByTxn, spendParts } from '../../supabase/functions/_shared/core/ledger.ts';
import { allocate, formatMoney, splitEven } from '../../supabase/functions/_shared/core/money.ts';

export const TZ = 'Asia/Kolkata';
export const USER_ID = '7c3f9a52-4b1e-4d6a-9f0e-5a1b2c3d4e5f';
export const EMAIL = 'qa@moneyfollows.test';

/** Same order as TABLES in src/data/store.ts (parents first). */
export const TABLES = [
  'payment_modes', 'accounts', 'categories', 'people', 'groups', 'group_members', 'payees', 'goals', 'loans',
  'recurrings', 'transactions', 'transaction_lines', 'shares', 'settlements', 'budgets', 'budget_overrides',
  'goal_moves', 'rules', 'templates', 'attachments', 'insights', 'share_links', 'net_worth_snapshots',
];

// ─── deterministic toolkit ──────────────────────────────────────────────────

const seedOf = (text) => createHash('sha256').update(text).digest().readUInt32LE(0);

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rngFor = (...key) => mulberry32(seedOf(key.join('|')));

/** A v4-shaped UUID from a name. SHA-256 keeps ids collision-free across ten thousand rows. */
export function uuidFor(name) {
  const h = createHash('sha256').update(name).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const pick = (r, list) => list[Math.floor(r() * list.length)];
const between = (r, lo, hi) => lo + r() * (hi - lo);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
function weighted(r, pairs) {
  const total = pairs.reduce((a, [, w]) => a + w, 0);
  let x = r() * total;
  for (const [v, w] of pairs) if ((x -= w) < 0) return v;
  return pairs[pairs.length - 1][0];
}
function poisson(r, lambda) {
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > limit);
  return k - 1;
}

const rupees = (n) => Math.round(n * 100); // for readable literals only; the data stays integer paise
const msOf = (date, min) => zonedToUtc(date, clock(min), TZ).getTime();
const iso = (ms) => new Date(ms).toISOString();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayMonth = (date) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

/** Resolves `today` into the local date, minute of day and the instant of "now". */
export function resolveNow(today) {
  let date;
  let min;
  if (!today) {
    const z = zonedNow(TZ);
    date = z.date;
    min = z.minutes;
  } else if (today.length > 10) {
    date = today.slice(0, 10);
    min = minutes(today.slice(11, 16));
  } else {
    date = today;
    min = 14 * 60 + 30; // afternoon: most of today's habits have already happened
  }
  return { date, min, ms: msOf(date, min) };
}

// ─── spending habits ────────────────────────────────────────────────────────
// perWeek: how often the habit fires. dow: weight per weekday (Mon..Sun). hours: [from, to, weight]
// windows in decimal hours. amt: [low, high] in rupees, `skew` > 1 favours the low end, `step` rounds.
// paise: chance of a non-round total (delivery and shopping totals have paise). accts: payment account odds.

const WEEKDAYS = [1.2, 1.2, 1.2, 1.2, 1.2, 0.6, 0.4];
const WEEKEND = [0.7, 0.7, 0.8, 0.9, 1.2, 1.6, 1.5];
const EVEN = [1, 1, 1, 1, 1, 1, 1];

const HABITS = [
  { key: 'tea', payees: ['Tea stall'], cat: 'food.chai', perWeek: 4.5, dow: [1.1, 1.1, 1.1, 1.1, 1.1, 0.8, 0.5], hours: [[9.5, 11, 0.4], [16, 18, 0.6]], amt: [10, 30], step: 5, accts: [['cash', 0.7], ['bank', 0.3]], notes: ['With the lab group'] },
  { key: 'canteen', payees: ['College canteen'], cat: 'food.mess', perWeek: 5, dow: [1.3, 1.3, 1.3, 1.3, 1.3, 0.3, 0], hours: [[12.75, 14, 1]], amt: [55, 110], step: 5, accts: [['bank', 0.55], ['wallet', 0.35], ['cash', 0.1]] },
  { key: 'swiggy', payees: ['Swiggy'], cat: 'food.delivery', perWeek: 1.7, dow: WEEKEND, hours: [[20, 23.5, 0.7], [12.75, 14, 0.3]], amt: [160, 460], skew: 1.2, paise: 0.55, accts: [['bank', 0.65], ['card', 0.35]], notes: ['Late night coding session', 'Rain, no mess'] },
  { key: 'zomato', payees: ['Zomato'], cat: 'food.delivery', perWeek: 0.9, dow: WEEKEND, hours: [[20, 23.5, 0.7], [12.75, 14, 0.3]], amt: [140, 400], skew: 1.2, paise: 0.5, accts: [['bank', 0.7], ['card', 0.3]] },
  { key: 'eatout', payees: ['Meghana Foods', 'Truffles', "Domino's Pizza", 'Chaayos', 'Third Wave Coffee'], cat: 'food.restaurants', perWeek: 0.45, dow: WEEKEND, hours: [[19, 22, 1]], amt: [250, 850], skew: 1.3, accts: [['bank', 0.85], ['card', 0.1], ['cash', 0.05]], notes: ['Birthday treat', 'Catch-up with the gang'], tags: ['friends'] },
  { key: 'metro', payees: ['Namma Metro'], cat: 'transport.metro', perWeek: 4, dow: [1.3, 1.3, 1.3, 1.3, 1.3, 0.3, 0.2], hours: [[8.25, 9.25, 0.55], [17.25, 19, 0.45]], amt: [30, 50], skew: 2, step: 5, accts: [['bank', 0.6], ['wallet', 0.4]] },
  { key: 'auto', payees: ['Auto'], cat: 'transport.cab', perWeek: 0.55, dow: EVEN, hours: [[8, 22, 1]], amt: [40, 90], step: 10, accts: [['cash', 0.9], ['bank', 0.1]], notes: ['No meter, bargained'] },
  { key: 'rapido', payees: ['Rapido'], cat: 'transport.cab', perWeek: 0.75, dow: EVEN, hours: [[8, 10, 0.5], [18, 22, 0.5]], amt: [55, 150], paise: 0.3, accts: [['bank', 0.8], ['wallet', 0.2]] },
  { key: 'uber', payees: ['Uber'], cat: 'transport.cab', perWeek: 0.15, dow: WEEKEND, hours: [[18, 23, 1]], amt: [140, 380], paise: 0.6, accts: [['card', 0.6], ['bank', 0.4]] },
  { key: 'blinkit', payees: ['Blinkit'], cat: 'groceries', perWeek: 0.6, dow: [1, 1.2, 1, 1, 1, 1, 1.4], hours: [[20.5, 23.8, 1]], amt: [150, 520], skew: 1.3, paise: 0.5, accts: [['bank', 0.7], ['card', 0.3]] },
  { key: 'zepto', payees: ['Zepto'], cat: 'groceries', perWeek: 0.45, dow: EVEN, hours: [[20, 23.5, 1]], amt: [130, 450], skew: 1.3, paise: 0.5, accts: [['bank', 0.75], ['card', 0.25]] },
  { key: 'myntra', payees: ['Myntra'], cat: 'shopping.clothes', perWeek: 0.25, dow: WEEKEND, hours: [[20, 23.5, 1]], amt: [599, 2199], skew: 1.2, paise: 0.35, accts: [['card', 0.85], ['bank', 0.15]] },
  { key: 'amazon', payees: ['Amazon'], cat: ['shopping.electronics', 'shopping.home', 'shopping'], perWeek: 0.35, dow: WEEKEND, hours: [[19, 23.5, 1]], amt: [199, 2499], skew: 1.5, paise: 0.4, accts: [['card', 0.7], ['bank', 0.3]] },
  { key: 'books', payees: ['Sapna Book House'], cat: 'education.books', perWeek: 0.1, dow: WEEKDAYS, hours: [[12, 18, 1]], amt: [250, 900], accts: [['bank', 1]], notes: ['Textbook for DBMS'] },
  { key: 'xerox', payees: ['Xerox & print shop'], cat: 'education.books', perWeek: 0.35, dow: WEEKDAYS, hours: [[10, 17, 1]], amt: [20, 120], step: 10, accts: [['cash', 1]] },
  { key: 'pvr', payees: ['PVR Cinemas'], cat: 'entertainment', perWeek: 0.28, dow: WEEKEND, hours: [[17, 21, 1]], amt: [350, 900], step: 10, accts: [['bank', 0.9], ['card', 0.1]], tags: ['movie'] },
  { key: 'pharmacy', payees: ['Apollo Pharmacy'], cat: 'health.medicines', perWeek: 0.2, dow: EVEN, hours: [[10, 21, 1]], amt: [80, 550], skew: 1.3, paise: 0.5, accts: [['bank', 0.85], ['cash', 0.15]] },
  { key: 'salon', payees: ['Naturals Salon'], cat: 'personal', perWeek: 0.12, dow: WEEKEND, hours: [[11, 18, 1]], amt: [150, 450], step: 10, accts: [['bank', 1]] },
  { key: 'gifts', payees: ['Archies Gallery'], cat: 'gifts', perWeek: 0.05, dow: WEEKEND, hours: [[11, 19, 1]], amt: [300, 1200], step: 50, accts: [['bank', 1]], notes: ['Birthday gift'] },
  { key: 'course', payees: ['Udemy'], cat: 'education.courses', perWeek: 0.04, dow: EVEN, hours: [[20, 23, 1]], amt: [449, 699], accts: [['card', 1]] },
];

/** Which budget group a category key belongs to; fixed things (rent, bills, subscriptions) return null. */
function groupOf(catKey) {
  if (!catKey) return 'others';
  if (catKey.startsWith('food')) return 'food';
  if (catKey.startsWith('shopping')) return 'shopping';
  if (catKey.startsWith('transport')) return 'transport';
  if (['groceries', 'entertainment', 'health.medicines', 'personal', 'gifts', 'education.books', 'education.courses', 'travel', 'other'].includes(catKey)) return 'others';
  return null;
}

// ─── the builder ────────────────────────────────────────────────────────────

export function buildFixture({ today, variant = 'student' } = {}) {
  if (!['student', 'stress', 'empty'].includes(variant)) throw new Error(`Unknown variant ${variant}. Use student, stress or empty.`);
  const now = resolveNow(today);
  const user = { id: USER_ID, email: EMAIL, display_name: 'Amish' };
  if (variant === 'empty') return buildEmpty(now, user);
  return buildFull(now, variant, user);
}

function buildEmpty(now, user) {
  const profile = {
    id: USER_ID,
    display_name: user.display_name,
    timezone: TZ,
    base_currency: 'INR',
    number_format: 'indian',
    month_start_day: 1,
    week_start: 1,
    upi_id: null,
    upi_name: null,
    settings: {},
    onboarded_at: null,
    created_at: iso(now.ms - 120_000),
    updated_at: iso(now.ms - 120_000),
  };
  return { user, profile, rows: Object.fromEntries(TABLES.map((t) => [t, []])), now, variant: 'empty' };
}

function buildFull(now, variant, user) {
  const stress = variant === 'stress';
  const today = now.date;
  const monthsBack = stress ? 36 : 6;
  const start = startOfMonth(addMonths(today, -monthsBack));
  const startMs = msOf(start, 9 * 60 + 30);
  const curStart = startOfMonth(today);
  const lastStart = startOfMonth(addMonths(today, -1));
  const rate = stress ? 3.1 : 1; // how many more habit events a day the stress variant has
  const nowOk = (date, min) => date < today || (date === today && min <= now.min - 3);
  const monthsAgo = (date) => (Number(today.slice(0, 4)) - Number(date.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(date.slice(5, 7));

  // Stable ids come from names, never from order, so the same account or category keeps its id across variants.
  const rowBase = (name, createdMs, updatedMs = createdMs) => ({
    id: uuidFor(name),
    user_id: USER_ID,
    created_at: iso(Math.min(createdMs, now.ms)),
    updated_at: iso(Math.min(updatedMs, now.ms)),
    deleted_at: null,
  });

  const rows = Object.fromEntries(TABLES.map((t) => [t, []]));

  // ── payment modes and categories (from the app's defaults) ────────────────
  const mode = {};
  DEFAULT_MODES.forEach((m, i) => {
    const row = { ...rowBase(`mode:${m.key}`, startMs + i), key: m.key, name: m.name, icon: m.icon, archived: false, position: i };
    mode[m.key] = row.id;
    rows.payment_modes.push(row);
  });

  const cat = {};
  const catKind = {}; // id -> 'expense' | 'income'
  let catPos = 0;
  for (const c of DEFAULT_CATEGORIES) {
    const parent = { ...rowBase(`cat:${c.key}`, startMs + 100 + catPos), parent_id: null, name: c.name, kind: c.kind, icon: c.icon, color: c.color, budget_type: c.budget_type, system_key: c.key, archived: false, position: catPos++ };
    cat[c.key] = parent.id;
    catKind[parent.id] = c.kind;
    rows.categories.push(parent);
    (c.children ?? []).forEach((ch, i) => {
      const child = { ...rowBase(`cat:${ch.key}`, startMs + 100 + catPos), parent_id: parent.id, name: ch.name, kind: c.kind, icon: ch.icon, color: c.color, budget_type: c.budget_type, system_key: ch.key, archived: false, position: i };
      catPos++;
      cat[ch.key] = child.id;
      catKind[child.id] = c.kind;
      rows.categories.push(child);
    });
  }
  const isExpenseCategory = (id) => catKind[id] === 'expense';

  // ── accounts ──────────────────────────────────────────────────────────────
  const emiDay = dayCycle(today, 11); // the phone EMI falls due about 11 days from today
  const emiFirst = firstOnDay(addMonths(start, monthsBack - 3), emiDay); // the loan is 3-4 months old
  const account = {};
  const mkAccount = (key, o) => {
    const row = {
      ...rowBase(`account:${key}`, startMs + 500 + rows.accounts.length),
      name: o.name, type: o.type, currency: 'INR', opening_balance: o.opening ?? 0, opening_date: o.openingDate ?? start,
      credit_limit: o.limit ?? null, statement_day: o.statementDay ?? null, due_day: o.dueDay ?? null,
      institution: o.institution ?? null, last4: o.last4 ?? null, color: o.color, icon: o.icon, default_mode_id: mode[o.mode],
      include_in_net_worth: true, archived: false, position: rows.accounts.length, note: o.note ?? null,
    };
    account[key] = row.id;
    rows.accounts.push(row);
  };
  mkAccount('hdfc', { name: 'HDFC Savings', type: 'bank', opening: rupees(18400), institution: 'HDFC Bank', last4: '4821', color: 'blue', icon: 'bank', mode: 'upi' });
  mkAccount('cash', { name: 'Cash', type: 'cash', opening: rupees(1500), color: 'green', icon: 'money', mode: 'cash' });
  mkAccount('card', { name: 'ICICI Amazon Pay', type: 'credit_card', opening: 0, limit: rupees(50000), statementDay: 18, dueDay: 5, institution: 'ICICI Bank', last4: '7733', color: 'orange', icon: 'credit-card', mode: 'credit_card' });
  mkAccount('paytm', { name: 'Paytm Wallet', type: 'wallet', opening: rupees(500), institution: 'Paytm', color: 'cyan', icon: 'wallet', mode: 'wallet' });
  mkAccount('mf', { name: 'Mutual funds', type: 'investment', opening: rupees(12000), institution: 'Groww', color: 'purple', icon: 'chart-line-up', mode: 'net_banking', note: 'Nifty 50 index fund' });
  mkAccount('emi', { name: 'Phone EMI', type: 'loan', opening: -rupees(15000), openingDate: addMonths(emiFirst, -1), institution: 'Bajaj Finserv', color: 'red', icon: 'hand-coins', mode: 'auto_debit', note: 'No-cost EMI' });

  // ── people and the Goa trip ───────────────────────────────────────────────
  const person = {};
  const mkPerson = (key, o) => {
    const row = { ...rowBase(`person:${key}`, startMs + 2_000_000 + rows.people.length), name: o.name, upi_id: o.upi ?? null, phone: o.phone ?? null, color: o.color, emoji: o.emoji ?? null, note: o.note ?? null, archived: false };
    person[key] = row.id;
    rows.people.push(row);
  };
  mkPerson('rahul', { name: 'Rahul', upi: 'rahul.k@okhdfcbank', phone: '+91 90000 11001', color: 'blue' });
  mkPerson('asha', { name: 'Asha', upi: 'asha.nair@oksbi', color: 'pink' });
  mkPerson('kabir', { name: 'Kabir', upi: 'kabir@ybl', phone: '+91 90000 11003', color: 'orange', note: 'Lab partner' });
  mkPerson('meera', { name: 'Meera', phone: '+91 90000 11004', color: 'purple' });
  mkPerson('dev', { name: 'Dev', upi: 'dev.s@paytm', color: 'green', note: 'Flatmate' });

  const tripStart = addDays(lastStart, 12);
  const tripEnd = addDays(tripStart, 3);
  const goaMembers = ['rahul', 'asha', 'kabir', 'meera'];
  const goaGroup = { ...rowBase('group:goa', msOf(addDays(tripStart, -20), 18 * 60)), name: 'Goa trip', kind: 'trip', emoji: '🏖️', color: 'teal', starts_on: tripStart, ends_on: tripEnd, note: 'Four days, five of us', archived: false };
  rows.groups.push(goaGroup);
  for (const k of goaMembers) rows.group_members.push({ ...rowBase(`member:goa:${k}`, msOf(addDays(tripStart, -20), 18 * 60 + 5)), group_id: goaGroup.id, person_id: person[k] });

  // ── payees (memory), built up as transactions name them ───────────────────
  const payees = new Map(); // match_key -> { name, cat, mode, acct, aliases }
  const payeeIdOf = (name, d = {}) => {
    const key = payeeKey(name);
    if (!payees.has(key)) payees.set(key, { name, key, cat: d.cat ?? null, mode: d.mode ?? null, acct: d.acct ?? null, aliases: d.aliases ?? [] });
    return uuidFor(`payee:${key}`);
  };
  const ALIASES = { swiggy: ['SWIGGY*ORDER', 'Bundl Technologies'], zomato: ['ZOMATO ORDER'], amazon: ['AMAZON PAY INDIA', 'AMZN Mktp'], 'namma metro': ['BMRCL'], jio: ['Reliance Jio'] };

  // ── transactions: drafts first, finished after calibration ────────────────
  const drafts = [];
  let draftCount = 0;
  const addTxn = (o) => {
    const d = {
      id: uuidFor(`txn:${variant}:${draftCount++}`), kind: 'expense', amount: 0, currency: 'INR', fx_rate: 1, amount_base: 0,
      account_id: null, to_account_id: null, to_amount: null, category_id: null, payee_id: null, payee: null, mode_id: null,
      note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual', recurring_id: null, goal_id: null,
      group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false, dedupe_key: null, meta: {},
      _date: today, _min: 12 * 60, _locked: false, _group: null, _paise: 0, ...o,
    };
    drafts.push(d);
    return d;
  };
  /** A named payee, a category and a payment account in one go. */
  const spend = (o) => {
    const { payee, catKey, acct, ...rest } = o;
    const accountId = account[acct];
    const modeKey = { hdfc: 'upi', cash: 'cash', card: 'credit_card', paytm: 'wallet' }[acct];
    const d = {
      account_id: accountId, mode_id: mode[o.modeKey ?? modeKey], category_id: catKey ? cat[catKey] : null,
      payee, payee_id: payee ? payeeIdOf(payee, { cat: catKey ? cat[catKey] : null, mode: mode[modeKey], acct: accountId }) : null, ...rest,
    };
    delete d.modeKey;
    return addTxn(d);
  };

  let refSeq = 0;
  /** One habit event on a day. */
  function habitDraft(h, date, min, r) {
    let amt = h.amt[0] + (h.amt[1] - h.amt[0]) * Math.pow(r(), h.skew ?? 1);
    if (h.step) amt = Math.max(h.amt[0], Math.round(amt / h.step) * h.step);
    const paise = h.paise && r() < h.paise ? 1 + Math.floor(r() * 99) : 0;
    const acct = { bank: 'hdfc', wallet: 'paytm', cash: 'cash', card: 'card' }[weighted(r, h.accts)];
    const catKey = Array.isArray(h.cat) ? pick(r, h.cat) : h.cat;
    const payee = pick(r, h.payees);
    let source = 'manual';
    const sr = r();
    if (date < addDays(start, 14) && sr < 0.6) source = 'import';
    else if ((acct === 'hdfc' || acct === 'card') && sr < 0.2) source = 'sms';
    else if (sr < 0.3) source = 'shortcut';
    else if (sr > 0.985) source = 'claude';
    const d = spend({
      payee, catKey, acct, _date: date, _min: min, amount: Math.round(amt) * 100 + paise, _paise: paise, _group: groupOf(catKey), source,
      note: r() < 0.06 && h.notes ? pick(r, h.notes) : null, tags: r() < 0.05 && h.tags ? [...h.tags] : [],
    });
    if (source === 'sms') {
      d.dedupe_key = `upi:${430_000_000_000 + (refSeq += 7919)}`;
      d.meta = { upi_ref: d.dedupe_key.slice(4), via: 'sms' };
    } else if (source === 'claude') d.meta = { via: 'claude', batch: 'statement-import' };
    else if (source === 'import') d._importAt = msOf(addDays(start, 15), 11 * 60);
    if (acct === 'card' && r() < 0.03) d.status = 'pending';
    return d;
  }

  // 1. Everyday habits.
  for (let date = start; date <= today; date = addDays(date, 1)) {
    const dow = weekdayOf(date) - 1;
    for (const h of HABITS) {
      const r = rngFor('habit', h.key, date);
      const wsum = h.dow.reduce((a, b) => a + b, 0);
      const n = poisson(r, (h.perWeek * rate * h.dow[dow]) / wsum);
      for (let i = 0; i < n; i++) {
        const window = weighted(r, h.hours.map((w) => [w, w[2]]));
        const min = Math.floor(between(r, window[0] * 60, window[1] * 60));
        if (!nowOk(date, min)) continue;
        habitDraft(h, date, min, r);
      }
    }
  }

  // 2. Recurring schedules: rent, subscriptions, recharge, allowance, SIP, EMI.
  const recurring = {};
  const recSpecs = [];
  const mkRec = (key, o) => {
    const dates = [];
    const stepDate = (n) => (o.freq === 'daily' ? addDays(o.anchor, n * o.interval) : addMonths(o.anchor, n * o.interval));
    for (let n = 0; ; n++) {
      const date = stepDate(n);
      if (o.ends && date > o.ends) break;
      if (date > addDays(today, 62)) break;
      dates.push(date);
    }
    const nextDue = o.nextDue ?? dates.find((d) => d > today) ?? stepDate(dates.length);
    recSpecs.push({ key, ...o, dates, nextDue });
    return nextDue;
  };

  const rentDay = dayCycle(today, 2);
  const rentFirst = firstOnDay(start, rentDay);
  mkRec('rent', { kind: 'bill', name: 'PG rent', amount: rupees(8000), freq: 'monthly', interval: 1, anchor: rentFirst, acct: 'hdfc', toAcct: null, catKey: 'rent', payee: 'Shree Sai PG', modeKey: 'upi', auto: false, remind: 2, source: 'manual', min: [10 * 60, 11 * 60 + 30], note: 'Due on the same day each month' });
  const jioNext = addDays(today, 5);
  mkRec('jio', { kind: 'bill', name: 'Jio recharge', amount: rupees(299), freq: 'daily', interval: 28, anchor: addDays(jioNext, -28 * Math.ceil(diffDays(start, jioNext) / 28)), acct: 'paytm', catKey: 'bills.mobile', payee: 'Jio', modeKey: 'wallet', auto: false, remind: 1, source: 'manual', min: [8 * 60, 21 * 60], note: '28-day plan, 1.5 GB a day' });
  const subDay = (offset) => firstOnDay(start, dayCycle(today, offset));
  mkRec('spotify', { kind: 'subscription', name: 'Spotify', amount: rupees(119), freq: 'monthly', interval: 1, anchor: subDay(9), acct: 'card', catKey: 'subscriptions', payee: 'Spotify', modeKey: 'credit_card', auto: true, remind: 1, source: 'recurring', min: [3 * 60, 6 * 60], note: 'Student plan' });
  mkRec('netflix', { kind: 'subscription', name: 'Netflix', amount: rupees(199), freq: 'monthly', interval: 1, anchor: subDay(13), acct: 'card', catKey: 'subscriptions', payee: 'Netflix', modeKey: 'credit_card', auto: true, remind: 1, source: 'recurring', min: [3 * 60, 6 * 60], note: 'Shared with Dev' });
  mkRec('icloud', { kind: 'subscription', name: 'iCloud+ 50 GB', amount: rupees(75), freq: 'monthly', interval: 1, anchor: subDay(20), acct: 'hdfc', catKey: 'subscriptions', payee: 'iCloud', modeKey: 'auto_debit', auto: true, remind: 1, source: 'recurring', min: [4 * 60, 7 * 60] });
  const trialEnd = addDays(today, 3);
  mkRec('youtube', {
    kind: 'subscription', name: 'YouTube Premium', amount: rupees(129), freq: 'monthly', interval: 1, anchor: trialEnd, acct: 'card', catKey: 'subscriptions', payee: 'YouTube Premium',
    modeKey: 'credit_card', auto: false, remind: 3, source: 'manual', min: [9 * 60, 10 * 60], trial: trialEnd, nextDue: trialEnd, noPast: true,
    history: [{ on: addDays(today, -27), amount: rupees(119) }], note: 'Free month. Cancel before it ends to skip the charge',
  });
  const allowanceFirst = start;
  mkRec('allowance', { kind: 'income', name: 'Monthly allowance', amount: rupees(15000), freq: 'monthly', interval: 1, anchor: allowanceFirst, acct: 'hdfc', catKey: 'income.allowance', payee: 'Papa', modeKey: 'upi', auto: false, remind: 0, source: 'manual', min: [8 * 60, 11 * 60] });
  const sipFirst = ymd(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 2);
  mkRec('sip', { kind: 'sip', name: 'Nifty 50 index SIP', amount: rupees(1000), freq: 'monthly', interval: 1, anchor: sipFirst, acct: 'hdfc', toAcct: 'mf', catKey: null, payee: null, modeKey: 'auto_debit', auto: true, remind: 1, source: 'recurring', min: [6 * 60, 8 * 60], note: 'Builds the emergency fund' });
  const emiAmount = rupees(1250);
  const emiLast = addMonths(emiFirst, 11);
  mkRec('emi', { kind: 'emi', name: 'Phone EMI', amount: emiAmount, freq: 'monthly', interval: 1, anchor: emiFirst, acct: 'hdfc', toAcct: 'emi', catKey: null, payee: null, modeKey: 'auto_debit', auto: true, remind: 2, source: 'recurring', min: [5 * 60, 9 * 60], ends: emiLast, note: '12 months, no-cost EMI' });

  // Goals are tracked from six months ago, so the SIPs inside that window count toward the emergency fund.
  const goalSince = startOfMonth(addMonths(today, -6));
  const sipDrafts = [];

  const loanRow = { ...rowBase('loan:phone', msOf(addMonths(emiFirst, -1), 12 * 60)), name: 'Phone EMI', direction: 'borrowed', lender: 'Bajaj Finserv', principal: rupees(15000), currency: 'INR', annual_rate: 0, start_date: addMonths(emiFirst, -1), tenure_months: 12, emi: emiAmount, account_id: account.emi, prepayments: [], closed: false, note: 'No-cost EMI on the phone' };
  rows.loans.push(loanRow);

  for (const spec of recSpecs) {
    const recId = uuidFor(`recurring:${spec.key}`);
    spec.id = recId;
    if (spec.noPast) continue;
    spec.dates.forEach((date, n) => {
      if (date > today || date < start) return;
      const r = rngFor('rec', spec.key, date);
      const min = Math.floor(between(r, spec.min[0], spec.min[1]));
      if (!nowOk(date, min)) return;
      const common = {
        _date: date, _min: min, amount: spec.amount, recurring_id: recId, source: spec.source,
        note: spec.key === 'jio' && r() < 0.15 ? 'Tried the 84-day plan, too pricey' : null,
      };
      if (spec.kind === 'income') {
        const d = addTxn({ ...common, kind: 'income', account_id: account[spec.acct], category_id: cat[spec.catKey], payee: spec.payee, payee_id: payeeIdOf(spec.payee, { cat: cat[spec.catKey], mode: mode.upi, acct: account.hdfc }), mode_id: mode[spec.modeKey] });
        if (r() < 0.3) d._min = Math.floor(between(r, 9 * 60, 20 * 60)); // "around the 1st": sometimes a day or two late
        if (r() < 0.3) d._date = addDays(date, 1 + Math.floor(r() * 2));
        if (d._date > today || !nowOk(d._date, d._min)) drafts.pop();
      } else if (spec.toAcct) {
        const d = addTxn({ ...common, kind: 'transfer', account_id: account[spec.acct], to_account_id: account[spec.toAcct], mode_id: mode[spec.modeKey], payee: spec.key === 'emi' ? 'Bajaj Finserv' : null });
        if (spec.key === 'sip' && date >= goalSince) {
          d.goal_id = uuidFor('goal:emergency');
          sipDrafts.push(d);
        }
      } else {
        spend({ ...common, payee: spec.payee, catKey: spec.catKey, acct: spec.acct, modeKey: spec.modeKey, _group: groupOf(spec.catKey) });
      }
    });
  }

  // 3. Other income: stipend, freelance gigs, interest, gifts.
  const incomeTxn = (date, min, amount, catKey, payee, o = {}) => {
    if (date < start || date > today || !nowOk(date, min)) return null;
    return addTxn({ kind: 'income', amount, account_id: account.hdfc, category_id: cat[catKey], payee, payee_id: payeeIdOf(payee, { cat: cat[catKey], mode: mode.upi, acct: account.hdfc }), mode_id: mode.upi, _date: date, _min: min, ...o });
  };
  for (let m = -monthsBack; m <= 0; m++) {
    const first = startOfMonth(addMonths(today, m));
    const ago = -m;
    const r = rngFor('income', first);
    if (ago % 6 >= 2 && ago % 6 <= 4) incomeTxn(ymd(+first.slice(0, 4), +first.slice(5, 7), 28), 11 * 60, rupees(7500), 'income.salary', 'Zenith Labs', { note: 'Internship stipend', tags: ['work'] });
    const gig = stress ? ago % 3 === 1 : ago === 5 || ago === 1;
    if (gig) {
      const big = ago === 1 || (stress && r() < 0.5);
      incomeTxn(addDays(first, 13 + Math.floor(r() * 8)), 16 * 60, rupees(big ? 6000 : 3500), 'income.freelance', big ? 'Orbit Labs' : 'Priya Menon', { note: big ? 'Landing page design' : 'Logo for Spice Cafe', tags: ['work'] });
    }
    // Quarterly savings interest, a few odd paise.
    if ([3, 6, 9, 12].includes(+first.slice(5, 7))) incomeTxn(ymd(+first.slice(0, 4), +first.slice(5, 7), daysInMonth(first)), 23 * 60 + 10, 4000 + Math.floor(r() * 3500), 'income.interest', 'HDFC Bank', { note: 'Quarterly interest' });
  }
  incomeTxn(addDays(today, -2), 15 * 60, rupees(2500), 'income.freelance', 'Orbit Labs', { note: 'UI fixes', tags: ['work'] });
  incomeTxn(addDays(tripStart, -9), 13 * 60, rupees(5000), 'income.gifts', 'Papa', { note: 'Goa trip money' });
  incomeTxn(addDays(today, -40), 18 * 60, rupees(2100), 'income.gifts', 'Nani', { note: 'Birthday blessing' });

  // 4. Refunds: a purchase and the money coming back, in the same expense category.
  const refundPair = (daysAgo, back, payee, catKey, amount, acct, why) => {
    const bought = addDays(today, -daysAgo);
    if (bought < start) return;
    const spent = spend({ payee, catKey, acct, _date: bought, _min: 21 * 60, amount, _locked: true, _group: groupOf(catKey), note: 'Returned' });
    const refundDate = addDays(bought, back);
    if (refundDate > today || !nowOk(refundDate, 11 * 60)) return;
    addTxn({
      kind: 'income', amount, account_id: account[acct], category_id: cat[catKey], payee, payee_id: spent.payee_id, mode_id: spent.mode_id,
      _date: refundDate, _min: 11 * 60, _locked: true, note: why,
    });
  };
  refundPair(41, 6, 'Myntra', 'shopping.clothes', rupees(899), 'card', 'Refund: size did not fit');
  refundPair(10, 1, 'Swiggy', 'food.delivery', rupees(268), 'hdfc', 'Refund: item missing');
  refundPair(70, 7, 'Amazon', 'shopping.electronics', rupees(1299), 'card', 'Refund: cable returned');

  // 5. One-offs: train tickets, a refundable deposit, a cash reconcile.
  const booked = addDays(tripStart, -26);
  for (const leg of ['Bengaluru to Madgaon', 'Madgaon to Bengaluru']) {
    spend({ payee: 'IRCTC', catKey: 'transport.train', acct: 'hdfc', _date: booked, _min: 19 * 60 + (leg.startsWith('Beng') ? 5 : 8), amount: rupees(1125), _locked: true, note: leg, tags: ['trip', 'goa'] });
  }
  spend({ payee: 'Chemistry lab', catKey: 'education.fees', acct: 'hdfc', _date: addDays(today, -80), _min: 11 * 60, amount: rupees(1500), _locked: true, exclude_from_budget: true, note: 'Lab caution deposit, refundable' });
  addTxn({ kind: 'adjustment', amount: -rupees(140), account_id: account.cash, _date: addDays(today, -23), _min: 22 * 60, note: 'Cash count was short', source: 'manual' });

  // 6. Splits with people. Shares always add up to the amount; my_share is my own part.
  const splitTxn = (o) => {
    const { among, paidBy, date, min, amount, catKey, payee, note, tags, group, sizes } = o;
    const portions = sizes ?? splitEven(amount, among.length);
    const shareOf = (who) => portions[among.indexOf(who)] ?? 0;
    const t = addTxn({
      amount, category_id: cat[catKey], payee, payee_id: payeeIdOf(payee, { cat: cat[catKey], mode: mode.upi, acct: account.hdfc }), note: note ?? null, tags: tags ?? [],
      account_id: paidBy === 'me' ? account.hdfc : null, mode_id: paidBy === 'me' ? mode.upi : null,
      paid_by_person_id: paidBy === 'me' ? null : person[paidBy], group_id: group ? goaGroup.id : null,
      my_share: shareOf('me'), _date: date, _min: min, _locked: true, _group: groupOf(catKey),
    });
    t._shares = among.map((who) => ({ person_id: who === 'me' ? null : person[who], amount: shareOf(who) }));
    return t;
  };
  const trip = (day) => addDays(tripStart, day);
  const five = ['me', 'rahul', 'asha', 'kabir', 'meera'];
  const goaTags = ['trip', 'goa'];
  splitTxn({ among: five, paidBy: 'me', date: trip(0), min: 14 * 60, amount: rupees(9600), catKey: 'travel', payee: 'Baga Beach Stay', note: 'Three nights, 5 sharing', tags: goaTags, group: true });
  splitTxn({ among: five, paidBy: 'me', date: trip(0), min: 11 * 60 + 40, amount: rupees(1800), catKey: 'transport.cab', payee: 'Goa Taxi', note: 'Airport pickup', tags: goaTags, group: true });
  splitTxn({ among: five, paidBy: 'rahul', date: trip(1), min: 9 * 60 + 30, amount: rupees(3000), catKey: 'transport.cab', payee: 'Scooter rental', note: 'Two scooters, two days', tags: goaTags, group: true });
  splitTxn({ among: five, paidBy: 'asha', date: trip(1), min: 21 * 60, amount: rupees(4250), catKey: 'food.restaurants', payee: 'Britto Beach Shack', note: 'Dinner by the sea', tags: goaTags, group: true });
  splitTxn({ among: ['me', 'rahul', 'asha', 'kabir'], paidBy: 'kabir', date: trip(2), min: 12 * 60 + 15, amount: rupees(5500), catKey: 'entertainment', payee: 'Calangute Water Sports', note: 'Meera skipped this one', tags: goaTags, group: true });
  splitTxn({ among: five, paidBy: 'me', date: trip(3), min: 9 * 60, amount: rupees(1420), catKey: 'food.restaurants', payee: 'Cafe Bodega', note: 'Last breakfast', tags: goaTags, group: true });
  const D = (n) => addDays(today, -n);
  splitTxn({ among: ['me', 'dev', 'kabir'], paidBy: 'dev', date: D(11), min: 21 * 60 + 10, amount: rupees(1260), catKey: 'food.restaurants', payee: 'Barbeque Nation', note: 'Dev paid, split 3 ways', tags: ['friends'] });
  splitTxn({ among: ['me', 'asha', 'kabir', 'dev'], paidBy: 'asha', date: D(5), min: 18 * 60 + 20, amount: rupees(2400), catKey: 'gifts', payee: 'Cake and decorations', note: "Rahul's birthday surprise", tags: ['friends'] });
  splitTxn({ among: ['me', 'rahul', 'asha'], paidBy: 'me', date: D(9), min: 19 * 60 + 40, amount: rupees(840), catKey: 'entertainment', payee: 'PVR Cinemas', note: 'Three tickets, I booked', tags: ['movie'] });

  // 7. The review inbox: three recent bank SMS captures waiting for a look.
  const sms = (date, min, payee, catKey, acct, amount, ref) =>
    spend({ payee, catKey, acct, _date: date, _min: min, amount, source: 'sms', needs_review: true, _locked: true, _group: groupOf(catKey), dedupe_key: `upi:${ref}`, meta: { upi_ref: String(ref), via: 'sms', bank_last4: '4821' } });
  const yesterday = addDays(today, -1);
  const minAgo = clamp(now.min - 95, 6 * 60, now.min - 5);
  sms(today, minAgo, 'Zomato', 'food.delivery', 'hdfc', rupees(268) + 0, 430812345601);
  sms(yesterday, 21 * 60 + 12, 'Rapido', 'transport.cab', 'hdfc', rupees(94), 430812345602);
  sms(yesterday, 13 * 60 + 5, 'Cafe Coffee Day', null, 'hdfc', rupees(185), 430812345603);
  for (const d of drafts.slice(-3)) if (!nowOk(d._date, d._min)) d._min = Math.max(0, now.min - 10);

  // ── calibrate monthly spending so the budgets tell a story ────────────────
  // Habits are drawn at natural rates; each calendar month's free events are then scaled so every budget
  // group lands on a target. Past months wander around their budgets; the current month is shaped so
  // food is near 80%, shopping is over, and overall pacing is slightly under plan.
  const spendOf = (d) => (d.kind === 'expense' ? d.my_share ?? d.amount : d.kind === 'income' && isExpenseCategory(d.category_id) ? -d.amount : 0);
  const BASE = { food: rupees(6000), shopping: rupees(2500), transport: rupees(1500), others: rupees(2800) };
  const curDays = daysInMonth(curStart);
  const f = (diffDays(curStart, today) + 1) / curDays; // how far through the month we are
  const habitByKey = new Map(HABITS.map((h) => [h.key, h]));
  const FILLERS = { food: ['swiggy', 'zomato'], shopping: ['myntra', 'amazon'], transport: ['metro', 'rapido'], others: ['blinkit', 'pvr', 'pharmacy'] };
  const [kMin, kMax] = stress ? [0.2, 3] : [0.5, 1.8];
  const periodStarts = [...new Set(drafts.map((d) => startOfMonth(d._date)))].sort();
  for (const p of periodStarts) {
    const r = rngFor('target', p);
    const factors = { food: 0.84 + r() * 0.26, shopping: 0.72 + r() * 0.62, transport: 0.55 + r() * 0.3, others: 0.8 + r() * 0.4 };
    if (p === lastStart) {
      factors.food = 1.04;
      factors.shopping = 1.18; // over budget last month, so rollover has nothing to carry in
    }
    let targets;
    if (p === curStart) {
      targets = {
        food: BASE.food * Math.min(0.82, 1.15 * f), shopping: BASE.shopping * Math.min(1.38, 3.6 * f),
        transport: BASE.transport * 0.9 * f, others: BASE.others * 1.5 * f,
      };
    } else targets = Object.fromEntries(Object.entries(BASE).map(([k, v]) => [k, v * factors[k]]));
    for (const group of Object.keys(BASE)) {
      const inGroup = drafts.filter((d) => d._group === group && startOfMonth(d._date) === p && d.kind !== 'adjustment');
      const free = inGroup.filter((d) => !d._locked);
      const locked = inGroup.filter((d) => d._locked).reduce((a, d) => a + spendOf(d), 0);
      const want = Math.max(targets[group] - locked, targets[group] * 0.3);
      // A quiet month can have no shopping at all, or too little to scale up to the target. Add a few
      // ordinary events of that kind so the budget story holds whatever the dice said.
      const lastDay = p === curStart ? today : addDays(addMonths(p, 1), -1);
      for (let tries = 0; tries < 10; tries++) {
        const sum = free.reduce((a, d) => a + d.amount, 0);
        if (free.length && sum * kMax >= want * 0.9) break;
        const r = rngFor('filler', group, p, tries);
        const h = habitByKey.get(pick(r, FILLERS[group]));
        const date = addDays(p, Math.floor(r() * (diffDays(p, lastDay) + 1)));
        const min = Math.floor(between(r, h.hours[0][0] * 60, h.hours[0][1] * 60));
        if (!nowOk(date, min)) continue;
        free.push(habitDraft(h, date, min, r));
      }
      if (!free.length) continue;
      const have = free.reduce((a, d) => a + d.amount, 0);
      const k = clamp(want / have, kMin, kMax);
      for (const d of free) d.amount = natural(d.amount * k, d._paise);
      const diff = want - free.reduce((a, d) => a + d.amount, 0);
      const biggest = free.reduce((a, d) => (d.amount > a.amount ? d : a), free[0]);
      if (Math.abs(diff) < biggest.amount * 0.35) biggest.amount = Math.max(500, biggest.amount + Math.round(diff / 100) * 100);
    }
  }
  /** Scaled amounts go back to numbers a person would pay: whole ₹5 for small, whole ₹1 plus the same paise otherwise. */
  function natural(paise, paiseTail) {
    if (paise < 10000) return Math.max(500, Math.round(paise / 500) * 500);
    return Math.round(paise / 100) * 100 + paiseTail;
  }

  // Cards: what a statement asks for is what was spent in that cycle, so the bill-payment transfers are exact.
  const cardEffect = (d) => (d.account_id !== account.card ? 0 : d.kind === 'expense' ? d.amount : d.kind === 'income' ? -d.amount : 0);
  for (let m = -monthsBack + 1; m <= 0; m++) {
    const payMonth = startOfMonth(addMonths(today, m));
    const prev = addMonths(payMonth, -1);
    const statementEnd = ymd(+prev.slice(0, 4), +prev.slice(5, 7), 18);
    const cycleStart = addDays(addMonths(statementEnd, -1), 1);
    const total = drafts.filter((d) => d._date >= cycleStart && d._date <= statementEnd).reduce((a, d) => a + cardEffect(d), 0);
    const r = rngFor('cardpay', payMonth);
    const date = addDays(payMonth, 1 + Math.floor(r() * 3)); // 2nd to 4th, ahead of the 5th due day
    const min = Math.floor(between(r, 10 * 60, 21 * 60));
    if (total <= 0 || date < start || date > today || !nowOk(date, min)) continue;
    addTxn({ kind: 'transfer', amount: total, account_id: account.hdfc, to_account_id: account.card, mode_id: mode.net_banking, payee: 'ICICI Amazon Pay card', _date: date, _min: min, note: `Statement ${dayMonth(cycleStart)} to ${dayMonth(statementEnd)}`, source: 'manual' });
  }

  // Last, top-ups so cash, wallet and bank never go negative (people do move money when they run out).
  const sorted = () => drafts.slice().sort((a, b) => msOf(a._date, a._min) - msOf(b._date, b._min));
  const bal = new Map(rows.accounts.map((a) => [a.id, a.opening_balance]));
  const effect = (d, id) => {
    let e = 0;
    if (d.account_id === id) e += d.kind === 'expense' || d.kind === 'transfer' ? -d.amount : d.amount;
    if (d.kind === 'transfer' && d.to_account_id === id) e += d.amount;
    return e;
  };
  const apply = (d) => {
    for (const id of [d.account_id, d.to_account_id]) if (id) bal.set(id, bal.get(id) + effect(d, id));
  };
  const tops = [];
  for (const d of sorted()) {
    const inject = (kind, o) => {
      const min = Math.max(0, d._min - 20);
      const t = addTxn({ kind, _date: d._date, _min: min, _locked: true, ...o });
      tops.push(t);
      apply(t);
    };
    for (const [key, size] of [['cash', rupees(1000)], ['paytm', rupees(500)]]) {
      const id = account[key];
      if (bal.get(id) + effect(d, id) < 0) {
        const need = -(bal.get(id) + effect(d, id));
        const amount = Math.max(size, Math.ceil(need / size) * size);
        inject('transfer', { amount, account_id: account.hdfc, to_account_id: id, mode_id: key === 'cash' ? mode.debit_card : mode.upi, note: key === 'cash' ? 'ATM withdrawal' : 'Wallet top-up', payee: key === 'cash' ? 'HDFC ATM' : 'Paytm' });
      }
    }
    if (bal.get(account.hdfc) + effect(d, account.hdfc) < rupees(300)) {
      const need = rupees(300) - (bal.get(account.hdfc) + effect(d, account.hdfc));
      inject('income', { amount: Math.ceil(need / rupees(1000)) * rupees(1000) + rupees(2000), account_id: account.hdfc, category_id: cat['income.gifts'], payee: 'Papa', payee_id: payeeIdOf('Papa', { cat: cat['income.gifts'], mode: mode.upi, acct: account.hdfc }), mode_id: mode.upi, note: 'Extra from Papa' });
    }
    apply(d);
  }

  // ── tidy the drafts into rows ─────────────────────────────────────────────
  const txnRows = [];
  for (const d of sorted()) {
    const ms = msOf(d._date, d._min);
    const r = rngFor('stamp', d.id);
    const created = d._importAt ?? Math.min(ms + (d.source === 'manual' ? Math.floor(r() * 3) : 1) * 60_000 + 20_000, now.ms);
    const edited = !d._importAt && r() < 0.04 ? Math.min(created + (1 + Math.floor(r() * 60)) * 3_600_000, now.ms) : created;
    const row = {
      id: d.id, user_id: USER_ID, kind: d.kind, amount: d.amount, currency: 'INR', fx_rate: 1, amount_base: d.amount, account_id: d.account_id,
      to_account_id: d.to_account_id, to_amount: d.to_amount, category_id: d.category_id, payee_id: d.payee_id, payee: d.payee, mode_id: d.mode_id,
      occurred_at: iso(ms), note: d.note, tags: d.tags, status: d.status, needs_review: d.needs_review, source: d.source, recurring_id: d.recurring_id,
      goal_id: d.goal_id, group_id: d.group_id, paid_by_person_id: d.paid_by_person_id, my_share: d.my_share, exclude_from_budget: d.exclude_from_budget,
      dedupe_key: d.dedupe_key, meta: d.meta, created_at: iso(created), updated_at: iso(edited), deleted_at: null,
    };
    txnRows.push(row);
    for (const s of d._shares ?? []) rows.shares.push({ ...rowBase(`share:${d.id}:${s.person_id ?? 'me'}`, created), transaction_id: d.id, person_id: s.person_id, amount: s.amount });
  }
  rows.transactions = txnRows;

  // Category-split lines on a few big baskets.
  const lineFor = (payee, minAmount, parts) => {
    const t = [...txnRows].reverse().find((x) => x.payee === payee && x.kind === 'expense' && x.amount >= minAmount && x.occurred_at > iso(now.ms - 70 * 86_400_000));
    if (!t) return;
    const amounts = allocate(t.amount, parts.map((p) => p[1]));
    parts.forEach(([catKey], i) => rows.transaction_lines.push({ ...rowBase(`line:${t.id}:${i}`, Date.parse(t.created_at)), transaction_id: t.id, category_id: cat[catKey], amount: amounts[i], note: null, position: i }));
  };
  lineFor('Blinkit', rupees(250), [['groceries', 7], ['personal', 3]]);
  lineFor('Amazon', rupees(1200), [['shopping.electronics', 7], ['education.books', 3]]);
  lineFor('Zepto', rupees(250), [['groceries', 8], ['health.medicines', 2]]);

  // Receipts on three purchases (the harness serves a placeholder picture for the paths).
  for (const [i, payee] of ['Amazon', 'Apollo Pharmacy', 'Sapna Book House'].entries()) {
    const t = [...txnRows].reverse().find((x) => x.payee === payee && x.kind === 'expense');
    if (!t) continue;
    const id = uuidFor(`attachment:${t.id}`);
    rows.attachments.push({ ...rowBase(`attachment:${t.id}`, Date.parse(t.created_at) + 60_000), transaction_id: t.id, path: `${USER_ID}/${id}.jpg`, mime: 'image/jpeg', size: 160_000 + i * 21_000, width: 1080, height: 1440 });
  }

  // ── settlements: settle up, lend and borrow ───────────────────────────────
  const settle = (name, o) => {
    const ms = msOf(o.date, o.min);
    rows.settlements.push({
      ...rowBase(`settlement:${name}`, ms + 30_000), kind: o.kind ?? 'settle', from_person_id: o.from === 'me' ? null : person[o.from], to_person_id: o.to === 'me' ? null : person[o.to],
      amount: o.amount, currency: 'INR', account_id: o.acct ? account[o.acct] : null, mode_id: o.acct === 'cash' ? mode.cash : mode.upi,
      group_id: o.group ? goaGroup.id : null, occurred_at: iso(ms), due_on: o.due ?? null, note: o.note ?? null,
    });
  };
  settle('rahul-goa', { from: 'rahul', to: 'me', amount: rupees(1000), date: addDays(tripEnd, 3), min: 20 * 60, acct: 'hdfc', group: true, note: 'Part payment for Goa' });
  settle('asha-goa', { from: 'asha', to: 'me', amount: rupees(1994), date: addDays(tripEnd, 2), min: 19 * 60, acct: 'hdfc', group: true, note: 'Settled up' });
  settle('meera-goa', { from: 'meera', to: 'me', amount: rupees(1500), date: addDays(tripEnd, 5), min: 17 * 60, acct: 'hdfc', group: true, note: 'Rest after the stipend' });
  settle('rahul-lend', { kind: 'lend', from: 'me', to: 'rahul', amount: rupees(500), date: D(6), min: 15 * 60, acct: 'hdfc', due: addDays(today, 5), note: 'For his bike repair' });
  settle('dev-borrow', { kind: 'borrow', from: 'dev', to: 'me', amount: rupees(800), date: D(3), min: 22 * 60, acct: 'hdfc', note: 'Borrowed for the fest pass' });
  settle('kabir-lend', { kind: 'lend', from: 'me', to: 'kabir', amount: rupees(300), date: D(22), min: 13 * 60, acct: 'cash', note: 'Lab record fees' });
  settle('kabir-back', { from: 'kabir', to: 'me', amount: rupees(300), date: D(16), min: 14 * 60, acct: 'cash', note: 'Returned' });
  // Keep only settlements inside the fixture window and not in the future.
  rows.settlements = rows.settlements.filter((s) => s.occurred_at <= iso(now.ms) && s.occurred_at >= iso(startMs));

  // ── budgets ───────────────────────────────────────────────────────────────
  const budget = {};
  const mkBudget = (key, catKey, amount, rollover) => {
    const row = { ...rowBase(`budget:${key}`, startMs + 3_000_000 + rows.budgets.length), category_id: catKey ? cat[catKey] : null, amount, rollover, starts_on: start };
    budget[key] = row.id;
    rows.budgets.push(row);
  };
  mkBudget('overall', null, rupees(22000), false);
  mkBudget('food', 'food', rupees(6000), false);
  mkBudget('transport', 'transport', rupees(1500), false);
  mkBudget('shopping', 'shopping', rupees(2500), true);
  mkBudget('subscriptions', 'subscriptions', rupees(600), false);
  rows.budget_overrides.push({ ...rowBase('override:transport', msOf(curStart, 10 * 60)), budget_id: budget.transport, period_start: curStart, amount: rupees(2000) });

  // ── recurrings (rows) ─────────────────────────────────────────────────────
  for (const spec of recSpecs) {
    const payeeId = spec.payee ? payeeIdOf(spec.payee, { cat: spec.catKey ? cat[spec.catKey] : null, mode: mode[spec.modeKey], acct: account[spec.acct] }) : null;
    rows.recurrings.push({
      ...rowBase(`recurring:${spec.key}`, spec.noPast ? msOf(addDays(today, -27), 10 * 60) : startMs + 4_000_000 + rows.recurrings.length),
      kind: spec.kind, name: spec.name, amount: spec.amount, currency: 'INR', account_id: account[spec.acct], to_account_id: spec.toAcct ? account[spec.toAcct] : null,
      category_id: spec.catKey ? cat[spec.catKey] : null, payee_id: payeeId, mode_id: mode[spec.modeKey], freq: spec.freq, interval: spec.interval,
      anchor_date: spec.anchor, day_rule: 'same', next_due: spec.nextDue, ends_on: spec.ends ?? null, auto_post: spec.auto, remind_days: spec.remind,
      trial_ends_on: spec.trial ?? null, status: 'active', loan_id: spec.key === 'emi' ? loanRow.id : null, price_history: spec.history ?? [], note: spec.note ?? null,
    });
  }

  // ── goals and their moves ─────────────────────────────────────────────────
  const goal = {};
  const mkGoal = (key, o) => {
    const row = { ...rowBase(`goal:${key}`, o.created), name: o.name, emoji: o.emoji, color: o.color, target: o.target, currency: 'INR', target_date: o.date, account_id: o.acct ? account[o.acct] : null, starting_amount: 0, completed_at: null, celebrated_at: null, archived: false, position: rows.goals.length, note: o.note ?? null };
    goal[key] = row;
    rows.goals.push(row);
  };
  const move = (g, key, amount, ms, o = {}) => rows.goal_moves.push({ ...rowBase(`move:${key}`, ms), goal_id: g.id, amount, occurred_at: iso(Math.min(ms, now.ms)), transaction_id: o.txn ?? null, note: o.note ?? null });
  mkGoal('laptop', { name: 'New laptop', emoji: '💻', color: 'blue', target: rupees(80000), date: addDays(today, 150), acct: 'hdfc', created: msOf(goalSince, 10 * 60), note: 'MacBook Air for the final year' });
  mkGoal('emergency', { name: 'Emergency fund', emoji: '🛟', color: 'green', target: rupees(30000), date: addDays(today, 240), acct: 'mf', created: msOf(goalSince, 10 * 60 + 5), note: 'Three months of rent and food' });
  mkGoal('concert', { name: 'Concert tickets', emoji: '🎟️', color: 'pink', target: rupees(4500), date: addDays(today, 18), acct: null, created: msOf(addDays(today, -30), 10 * 60) });
  // Laptop: 34% (₹27,200 of ₹80,000), earmarked in four steps.
  [[4, 3, 6000], [3, 4, 4500], [2, 5, 3700], [1, 6, 3000]].forEach(([ago, day, amount], i) => {
    const first = startOfMonth(addMonths(today, -ago));
    const date = ymd(+first.slice(0, 4), +first.slice(5, 7), day);
    if (date >= goalSince && date <= today) move(goal.laptop, `laptop:${i}`, rupees(amount), msOf(date, 20 * 60), { note: i === 0 ? 'From the freelance gig' : null });
  });
  const laptopMoves = rows.goal_moves.filter((m) => m.goal_id === goal.laptop.id).reduce((a, m) => a + m.amount, 0);
  goal.laptop.starting_amount = Math.round(0.34 * goal.laptop.target) - laptopMoves;
  // Emergency fund: each SIP adds ₹1,000; the starting amount lifts the total to 72%.
  for (const d of sipDrafts) move(goal.emergency, `sip:${d.id}`, d.amount, msOf(d._date, d._min), { txn: d.id });
  const emergencyMoves = rows.goal_moves.filter((m) => m.goal_id === goal.emergency.id).reduce((a, m) => a + m.amount, 0);
  goal.emergency.starting_amount = Math.round(0.72 * goal.emergency.target) - emergencyMoves;
  // Concert tickets: exactly reached two days ago, never celebrated, so the celebration can be previewed.
  [[21, 1500], [12, 1500], [2, 1500]].forEach(([ago, amount], i) => move(goal.concert, `concert:${i}`, rupees(amount), msOf(D(ago), 18 * 60)));
  goal.concert.completed_at = iso(msOf(D(2), 18 * 60));
  for (const g of rows.goals) g.updated_at = iso(Math.max(Date.parse(g.updated_at), ...rows.goal_moves.filter((m) => m.goal_id === g.id).map((m) => Date.parse(m.created_at))));

  // ── payee rows, templates, rules, share links ─────────────────────────────
  const use = new Map();
  for (const t of txnRows) {
    if (!t.payee_id) continue;
    const u = use.get(t.payee_id) ?? { n: 0, first: t.created_at, last: t.occurred_at };
    u.n++;
    if (t.occurred_at > u.last) u.last = t.occurred_at;
    if (t.created_at < u.first) u.first = t.created_at;
    use.set(t.payee_id, u);
  }
  for (const p of payees.values()) {
    const id = uuidFor(`payee:${p.key}`);
    // A payee can exist before its first transaction (a subscription still in its free trial).
    const u = use.get(id) ?? { n: 0, first: iso(msOf(addDays(today, -27), 10 * 60)), last: null };
    const touched = Math.max(Date.parse(u.first), u.last ? Date.parse(u.last) : 0);
    rows.payees.push({ ...rowBase(`payee:${p.key}`, Date.parse(u.first), touched), name: p.name, match_key: p.key, aliases: ALIASES[p.key] ?? p.aliases, category_id: p.cat, mode_id: p.mode, account_id: p.acct, use_count: u.n, last_used_at: u.last });
  }

  const mkTemplate = (key, o) => rows.templates.push({ ...rowBase(`template:${key}`, startMs + 5_000_000 + rows.templates.length), name: o.name, kind: o.kind ?? 'expense', amount: o.amount, category_id: o.catKey ? cat[o.catKey] : null, account_id: account[o.acct], to_account_id: o.to ? account[o.to] : null, mode_id: o.modeKey ? mode[o.modeKey] : null, payee: o.payee ?? null, note: null, tags: [], position: rows.templates.length });
  mkTemplate('chai', { name: 'Chai', amount: rupees(20), catKey: 'food.chai', acct: 'cash', modeKey: 'cash', payee: 'Tea stall' });
  mkTemplate('metro', { name: 'Metro', amount: rupees(40), catKey: 'transport.metro', acct: 'hdfc', modeKey: 'upi', payee: 'Namma Metro' });
  mkTemplate('canteen', { name: 'Canteen lunch', amount: rupees(70), catKey: 'food.mess', acct: 'hdfc', modeKey: 'upi', payee: 'College canteen' });
  mkTemplate('topup', { name: 'Wallet top-up', kind: 'transfer', amount: rupees(500), acct: 'hdfc', to: 'paytm', modeKey: 'upi' });
  mkTemplate('auto', { name: 'Auto', amount: rupees(60), catKey: 'transport.cab', acct: 'cash', modeKey: 'cash', payee: 'Auto' });

  const mkRule = (key, o) => rows.rules.push({ ...rowBase(`rule:${key}`, startMs + 6_000_000 + rows.rules.length), name: o.name, match: o.match, conditions: o.conditions, actions: o.actions, priority: rows.rules.length, enabled: true, applied_count: o.applied ?? 0 });
  mkRule('delivery', { name: 'Swiggy and Zomato are food delivery', match: 'any', conditions: [{ field: 'payee', op: 'contains', value: 'swiggy' }, { field: 'payee', op: 'contains', value: 'zomato' }], actions: { category_id: cat['food.delivery'] }, applied: use.get(uuidFor('payee:swiggy'))?.n ?? 0 });
  mkRule('metro', { name: 'Metro rides', match: 'all', conditions: [{ field: 'payee', op: 'contains', value: 'metro' }, { field: 'amount', op: 'lt', value: 10000 }], actions: { category_id: cat['transport.metro'], mark_reviewed: true }, applied: use.get(uuidFor('payee:namma metro'))?.n ?? 0 });
  mkRule('subs', { name: 'Streaming and music subscriptions', match: 'any', conditions: ['spotify', 'netflix', 'youtube', 'icloud'].map((v) => ({ field: 'payee', op: 'contains', value: v })), actions: { category_id: cat.subscriptions, mark_reviewed: true }, applied: 14 });

  const tokenOf = (name) => createHash('sha256').update(`share:${name}`).digest('base64url').slice(0, 24);
  rows.share_links.push({ ...rowBase('share:meera', msOf(D(6), 20 * 60)), kind: 'person', person_id: person.meera, group_id: null, token: tokenOf('meera'), expires_at: iso(msOf(D(6), 20 * 60) + 30 * 86_400_000), view_count: 2, last_viewed_at: iso(msOf(D(4), 9 * 60)) });
  rows.share_links.push({ ...rowBase('share:goa', msOf(addDays(tripEnd, 1), 20 * 60)), kind: 'group', person_id: null, group_id: goaGroup.id, token: tokenOf('goa'), expires_at: iso(Math.max(now.ms + 86_400_000, msOf(addDays(tripEnd, 1), 20 * 60) + 30 * 86_400_000)), view_count: 5, last_viewed_at: iso(msOf(D(8), 11 * 60)) });

  // ── soft-deleted rows, so Recently deleted has content ────────────────────
  const stampDel = (ago) => msOf(D(ago), 16 * 60 + 20);
  const delTxn = (name, ago, o, withShares) => {
    const deleted = Math.min(stampDel(ago), now.ms - 60_000);
    const made = deleted - 3_600_000 * 30;
    const swig = txnRows.find((t) => t.payee === (o.payee ?? 'Swiggy')) ?? txnRows[0];
    const row = {
      ...txnRows[0], ...o, id: uuidFor(`deleted:${name}`), kind: 'expense', currency: 'INR', fx_rate: 1, amount_base: o.amount, my_share: null, recurring_id: null, goal_id: null, group_id: null,
      paid_by_person_id: null, to_account_id: null, to_amount: null, needs_review: false, status: 'cleared', source: 'manual', dedupe_key: null, meta: {}, tags: [], exclude_from_budget: false,
      occurred_at: iso(made), created_at: iso(made), updated_at: iso(deleted), deleted_at: iso(deleted),
      account_id: account.hdfc, mode_id: mode.upi, payee_id: swig.payee_id, ...(o.extra ?? {}),
    };
    delete row.extra;
    rows.transactions.push(row);
    if (withShares) {
      const parts = splitEven(row.amount, 3);
      row.my_share = parts[0];
      [null, person.rahul, person.asha].forEach((pid, i) => rows.shares.push({ ...rowBase(`deleted-share:${name}:${i}`, made, deleted), person_id: pid, transaction_id: row.id, amount: parts[i], deleted_at: iso(deleted) }));
    }
  };
  delTxn('dup-swiggy', 2, { amount: 31245, payee: 'Swiggy', category_id: cat['food.delivery'], note: 'Duplicate of the order above' });
  delTxn('wrong-auto', 9, { amount: rupees(600), payee: 'Auto', category_id: cat['transport.cab'], note: 'Typed ₹600 instead of ₹60', extra: { account_id: account.cash, mode_id: mode.cash } });
  delTxn('movie-night', 14, { amount: rupees(1200), payee: 'PVR Cinemas', category_id: cat.entertainment, note: 'Cancelled, show got moved' }, true);
  const delOther = (table, name, ago, row) => rows[table].push({ ...row, id: uuidFor(`deleted:${name}`), created_at: iso(stampDel(ago) - 86_400_000 * 5), updated_at: iso(Math.min(stampDel(ago), now.ms - 60_000)), deleted_at: iso(Math.min(stampDel(ago), now.ms - 60_000)) });
  delOther('templates', 'auto-template', 6, { ...rows.templates[4], name: 'Auto (old)', position: 9 });
  delOther('rules', 'test-rule', 12, { ...rows.rules[0], name: 'Test rule', priority: 9, applied_count: 0 });

  // ── profile ───────────────────────────────────────────────────────────────
  const profile = {
    id: USER_ID, display_name: user.display_name, timezone: TZ, base_currency: 'INR', number_format: 'indian', month_start_day: 1, week_start: 1,
    upi_id: 'amish@okhdfcbank', upi_name: 'Amish',
    settings: {
      default_account_id: account.hdfc, default_mode_id: mode.upi, haptics: true,
      notify: { bills: true, trials: true, budgets: true, card_due: true, iou_due: true, weekly_digest: true, daily_nudge: false },
      daily_nudge_time: '21:00',
      saved_filters: [{ id: uuidFor('filter:big'), name: 'Big spends', query: '>1000' }, { id: uuidFor('filter:goa'), name: 'Goa trip', query: '#goa' }, { id: uuidFor('filter:upi'), name: 'UPI only', query: 'upi' }],
    },
    onboarded_at: iso(startMs), created_at: iso(startMs - 600_000), updated_at: iso(Math.min(now.ms, startMs + 86_400_000)),
  };

  // ── net worth: a snapshot every Sunday night ──────────────────────────────
  const live = rows.transactions.filter((t) => !t.deleted_at).sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : 1));
  const settlements = rows.settlements.slice().sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : 1));
  let firstSunday = start;
  while (weekdayOf(firstSunday) !== 7) firstSunday = addDays(firstSunday, 1);
  const lastNight = addDays(today, -1);
  let ti = 0;
  let si = 0;
  for (let day = firstSunday; day <= lastNight; day = addDays(day, 7)) {
    const cutoff = iso(msOf(day, 23 * 60 + 59));
    while (ti < live.length && live[ti].occurred_at <= cutoff) ti++;
    while (si < settlements.length && settlements[si].occurred_at <= cutoff) si++;
    const balances = accountBalances(rows.accounts, live.slice(0, ti), settlements.slice(0, si), TZ, 'INR');
    let assets = 0;
    let liabilities = 0;
    const by = {};
    for (const [id, v] of balances) {
      by[id] = v;
      if (v >= 0) assets += v;
      else liabilities += -v;
    }
    const at = Math.min(msOf(addDays(day, 1), 5), now.ms);
    rows.net_worth_snapshots.push({ ...rowBase(`networth:${day}`, at), day, assets, liabilities, by_account: by });
  }

  // ── Claude's monthly note, written from the real numbers of last month ────
  rows.insights.push(makeInsight());
  function makeInsight() {
    const fmt = (n) => formatMoney(n, { format: 'indian', fraction: 'never' });
    const lastEnd = addDays(curStart, -1);
    const byLine = linesByTxn(rows.transaction_lines);
    const totals = new Map();
    let total = 0;
    for (const t of live) {
      const date = t.occurred_at.slice(0, 10);
      if (date < addDays(lastStart, -1) || date > addDays(lastEnd, 1)) continue;
      const local = new Date(Date.parse(t.occurred_at) + 330 * 60_000).toISOString().slice(0, 10);
      if (local < lastStart || local > lastEnd || t.exclude_from_budget) continue;
      for (const part of spendParts(t, byLine.get(t.id), isExpenseCategory)) {
        total += part.amount;
        const c = rows.categories.find((x) => x.id === part.category_id);
        const parent = c?.parent_id ? rows.categories.find((x) => x.id === c.parent_id) : c;
        const key = parent?.name ?? 'Uncategorised';
        totals.set(key, (totals.get(key) ?? 0) + part.amount);
      }
    }
    const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const monthName = MONTH_FULL[Number(lastStart.slice(5, 7)) - 1];
    const subs = rows.transactions.filter((t) => t.category_id === cat.subscriptions && t.occurred_at.slice(0, 7) === lastStart.slice(0, 7) && !t.deleted_at).reduce((a, t) => a + t.amount, 0);
    const at = Math.min(msOf(curStart, 10 * 60 + 30), now.ms);
    return {
      ...rowBase('insight:review', at), kind: 'monthly_review', title: `${monthName} in review`, period_start: lastStart, period_end: lastEnd, pinned: false,
      content: [
        `## ${monthName} at a glance`,
        '',
        `You spent **${fmt(total)}** of your **${fmt(rupees(22000))}** budget. The Goa trip is most of why this month ran hot.`,
        '',
        '### Where it went',
        ...top.map(([name, v]) => `- **${name}**: ${fmt(v)}`),
        '',
        '### Worth a look',
        `- Subscriptions came to **${fmt(subs)}** across three services. Only Netflix is shared, so ask Dev to split it.`,
        '- Shopping went over its budget, so nothing rolled into this month.',
        '- Friends still owe you for the trip. A reminder on the People tab sends them a link with the balance.',
        '',
        '### One thing to try',
        'Move a fixed amount to the emergency fund the day your allowance lands, before the month starts spending it.',
      ].join('\n'),
    };
  }

  // Rows leave the builder in a stable order (oldest first).
  for (const t of TABLES) rows[t].sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? -1 : 1) : a.created_at < b.created_at ? -1 : 1));

  return { user, profile, rows, now, variant };
}

/** The day-of-month (1 to 28) `offset` days after today, wrapping inside a 28-day cycle so every month has it. */
function dayCycle(today, offset) {
  const d = Number(today.slice(8, 10));
  return ((d - 1 + offset) % 28) + 1;
}
/** First date on or after `from` whose day-of-month is `day` (1 to 28). */
function firstOnDay(from, day) {
  const d = Number(from.slice(8, 10));
  const y = Number(from.slice(0, 4));
  const m = Number(from.slice(5, 7));
  return d <= day ? ymd(y, m, day) : addMonths(ymd(y, m, day), 1);
}

// ─── summary (for reports and tests) ────────────────────────────────────────

/** Headline numbers for the current budget month, bills, people and goals. */
export function summarize(fx) {
  const { rows, now } = fx;
  const today = now.date;
  const curStart = startOfMonth(today);
  const curEnd = addDays(addMonths(curStart, 1), -1);
  const catById = new Map(rows.categories.map((c) => [c.id, c]));
  const isExpenseCategory = (id) => catById.get(id)?.kind === 'expense';
  const parentOf = (id) => {
    const c = catById.get(id);
    return c?.parent_id ?? c?.id ?? null;
  };
  const byLine = linesByTxn(rows.transaction_lines);
  let spent = 0;
  const byParent = new Map();
  for (const t of rows.transactions) {
    if (t.deleted_at || t.exclude_from_budget) continue;
    const local = new Date(Date.parse(t.occurred_at) + 330 * 60_000).toISOString().slice(0, 10);
    if (local < curStart || local > curEnd) continue;
    for (const p of spendParts(t, byLine.get(t.id), isExpenseCategory)) {
      spent += p.amount;
      const key = parentOf(p.category_id);
      byParent.set(key, (byParent.get(key) ?? 0) + p.amount);
    }
  }
  const budgetOf = (catKey) => {
    const c = rows.categories.find((x) => x.system_key === catKey);
    return { cat: c, row: rows.budgets.find((b) => b.category_id === (c?.id ?? null)) };
  };
  const pctOf = (catKey) => {
    const { cat, row } = budgetOf(catKey);
    const override = row && rows.budget_overrides.find((o) => o.budget_id === row.id && o.period_start === curStart);
    const limit = override?.amount ?? row?.amount ?? 0;
    return { spent: byParent.get(cat?.id) ?? 0, limit, pct: limit ? Math.round(((byParent.get(cat?.id) ?? 0) / limit) * 100) : null };
  };
  const overall = rows.budgets.find((b) => b.category_id === null);
  const elapsed = diffDays(curStart, today) + 1;
  const plan = Math.round((overall.amount * elapsed) / daysInMonth(curStart));
  const soon = rows.recurrings
    .filter((r) => r.status === 'active' && ['bill', 'subscription', 'emi'].includes(r.kind) && r.next_due >= today && r.next_due <= addDays(today, 7))
    .map((r) => `${r.name} ${r.next_due}`);

  // Pairwise with me: positive = they owe me.
  const owe = new Map();
  const bump = (id, v) => owe.set(id, (owe.get(id) ?? 0) + v);
  const sharesByTxn = new Map();
  for (const s of rows.shares) if (!s.deleted_at) sharesByTxn.set(s.transaction_id, [...(sharesByTxn.get(s.transaction_id) ?? []), s]);
  for (const t of rows.transactions) {
    if (t.deleted_at) continue;
    const sh = sharesByTxn.get(t.id);
    if (!sh) continue;
    if (!t.paid_by_person_id) for (const s of sh) if (s.person_id) bump(s.person_id, s.amount);
    if (t.paid_by_person_id) bump(t.paid_by_person_id, -(sh.find((s) => !s.person_id)?.amount ?? 0));
  }
  for (const s of rows.settlements) {
    if (s.deleted_at) continue;
    if (s.from_person_id === null && s.to_person_id) bump(s.to_person_id, s.amount);
    if (s.to_person_id === null && s.from_person_id) bump(s.from_person_id, -s.amount);
  }
  const names = new Map(rows.people.map((p) => [p.id, p.name]));
  let owed = 0;
  let owing = 0;
  const perPerson = {};
  for (const [id, v] of owe) {
    perPerson[names.get(id)] = v;
    if (v > 0) owed += v;
    else owing += -v;
  }
  const goals = rows.goals.map((g) => {
    const moved = rows.goal_moves.filter((m) => m.goal_id === g.id && !m.deleted_at).reduce((a, m) => a + m.amount, 0);
    return `${g.name} ${Math.round(((g.starting_amount + moved) / g.target) * 100)}%`;
  });
  return {
    today,
    spent,
    budget: overall.amount,
    spentPct: Math.round((spent / overall.amount) * 100),
    planByToday: plan,
    underPlanBy: plan - spent,
    food: pctOf('food'),
    shopping: pctOf('shopping'),
    transport: pctOf('transport'),
    subscriptions: pctOf('subscriptions'),
    billsNext7Days: soon,
    owed,
    owing,
    perPerson,
    goals,
    inbox: rows.transactions.filter((t) => t.needs_review && !t.deleted_at).length,
    counts: Object.fromEntries(TABLES.map((t) => [t, rows[t].length])),
  };
}

// `node scripts/qa/fixture.mjs [student|stress|empty] [today]` prints the headline numbers.
if (import.meta.url === `file://${process.argv[1]}`) {
  const variant = process.argv[2] ?? 'student';
  const fx = buildFixture({ today: process.argv[3], variant });
  console.log(JSON.stringify(variant === 'empty' ? Object.fromEntries(TABLES.map((t) => [t, 0])) : summarize(fx), null, 2));
}
