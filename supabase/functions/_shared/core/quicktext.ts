// Natural shorthand parser for quick text entry, Apple Shortcuts, and clipboard assist.
// Examples:
//   "250 chai cash"
//   "income 15000 allowance upi yesterday"
//   "spent 450 on swiggy hdfc #late"

import type { Account, Category, ISODate, Minor, Payee, PaymentMode, TransactionKind, UUID } from './types.ts';
import { addDays, isISODate, todayISO } from './dates.ts';
import { cleanPayee, fold, titleCase } from './text.ts';

export interface QuickTextContext {
  today?: ISODate;
  defaultAccountId?: UUID | null;
  accounts?: Pick<Account, 'id' | 'name' | 'type' | 'institution' | 'last4' | 'default_mode_id' | 'archived'>[];
  categories?: Pick<Category, 'id' | 'name' | 'system_key' | 'kind' | 'parent_id' | 'archived'>[];
  modes?: Pick<PaymentMode, 'id' | 'name' | 'key' | 'archived'>[];
  payees?: Pick<Payee, 'id' | 'name' | 'aliases' | 'category_id' | 'mode_id'>[];
}

export interface ParsedQuickText {
  amount: Minor;
  kind: TransactionKind;
  payee: string;
  note: string;
  date: ISODate;
  tags: string[];
  modeSlug: string | null;
  modeId: UUID | null;
  accountHint: string | null;
  accountId: UUID | null;
  toAccountId: UUID | null;
  categoryHint: string | null;
  categoryId: UUID | null;
}

const INCOME_WORDS = new Set([
  'income',
  'received',
  'recvd',
  'credited',
  'credit',
  'earned',
  'salary',
  'stipend',
  'refund',
  'cashback',
  'got',
  'inflow',
]);

const EXPENSE_WORDS = new Set([
  'expense',
  'spent',
  'paid',
  'bought',
  'debited',
  'debit',
  'gave',
  'for',
]);

const TRANSFER_WORDS = new Set(['transfer', 'transferred', 'moved', 'shifted']);

const FILLER_WORDS = new Set([
  'on',
  'at',
  'to',
  'from',
  'in',
  'by',
  'via',
  'using',
  'through',
  'for',
  'with',
  'towards',
  'a',
  'an',
  'the',
  'my',
]);

const MODE_KEYWORDS: Record<string, string> = {
  upi: 'upi',
  gpay: 'upi',
  phonepe: 'upi',
  paytm: 'upi',
  bhim: 'upi',
  cash: 'cash',
  card: 'card',
  cc: 'card',
  dc: 'card',
  creditcard: 'card',
  debitcard: 'card',
  swipe: 'card',
  pos: 'card',
  netbanking: 'net_banking',
  neft: 'netbanking',
  imps: 'netbanking',
  rtgs: 'netbanking',
  wallet: 'wallet',
  bank: 'net_banking',
};

const KNOWN_BANKS = new Set([
  'hdfc',
  'sbi',
  'icici',
  'axis',
  'kotak',
  'idfc',
  'indusind',
  'yes',
  'federal',
  'canara',
  'pnb',
  'bob',
  'amex',
  'onecard',
  'rbl',
  'hsbc',
  'citi',
  'sc',
]);

const MONTHS: Record<string, number> = {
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

function parseAmountToken(token: string): Minor | null {
  const stripped = token
    .replace(/^(?:₹|rs\.?|inr)/i, '')
    .replace(/(?:\/-|\s*(?:₹|rs\.?|inr))$/i, '')
    .replace(/,/g, '')
    .trim();
  const m = /^(\d+(?:\.\d{1,2})?)(k)?$/i.exec(stripped);
  if (!m) return null;
  let num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (m[2]) num *= 1000;
  return Math.round(num * 100);
}

const monthOf = (w: string): number => (Object.prototype.hasOwnProperty.call(MONTHS, w) ? MONTHS[w] : 0);
const stripPunct = (t: string): string => t.toLowerCase().replace(/[.,;]+$/, '');

/**
 * A spelled-out date starting at token `i`: "5 nov", "nov 5", each with an optional 4-digit year.
 * These numbers are dates, never amounts. Returns null when the pair isn't a real calendar date.
 */
function namedDateAt(tokens: string[], i: number, defaultYear: number): { len: number; iso: ISODate } | null {
  const a = stripPunct(tokens[i] ?? '');
  const b = i + 1 < tokens.length ? stripPunct(tokens[i + 1]) : '';
  let day: number;
  let month: number;
  if (/^\d{1,2}$/.test(a) && monthOf(b)) {
    day = Number(a);
    month = monthOf(b);
  } else if (monthOf(a) && /^\d{1,2}$/.test(b)) {
    month = monthOf(a);
    day = Number(b);
  } else {
    return null;
  }
  if (day < 1 || day > 31) return null;
  let len = 2;
  let year = defaultYear;
  const c = i + 2 < tokens.length ? stripPunct(tokens[i + 2]) : '';
  if (/^(?:19|20)\d{2}$/.test(c)) {
    year = Number(c);
    len = 3;
  }
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (!isISODate(iso)) return null;
  return { len, iso };
}

/**
 * Parses a natural-language shorthand transaction string into structured fields.
 * Returns `null` if no valid positive amount can be extracted.
 */
export function parseQuickText(raw: string, ctx: QuickTextContext = {}): ParsedQuickText | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const baseToday = ctx.today && isISODate(ctx.today) ? ctx.today : todayISO();

  // 1. Extract #tags
  const tags: string[] = [];
  const withoutTags = trimmed.replace(/(?:^|\s)#([a-zA-Z0-9_-]{1,32})/g, (_full, tag: string) => {
    const lower = tag.toLowerCase();
    if (!tags.includes(lower)) tags.push(lower);
    return ' ';
  });

  // Tokenize preserving punctuation-free words
  const rawTokens = withoutTags
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  if (rawTokens.length === 0) return null;

  const consumed = new Array<boolean>(rawTokens.length).fill(false);

  // 2. Find amount token. "5 nov" / "nov 5 2026" are dates, so their numbers are skipped here.
  const defaultYear = Number(baseToday.slice(0, 4));
  let amount: Minor | null = null;
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    // Handle separate currency symbol like "Rs 250" or "INR 450"
    if (/^(?:₹|rs\.?|inr)$/i.test(tok) && i + 1 < rawTokens.length) {
      const nextMinor = parseAmountToken(rawTokens[i + 1]);
      if (nextMinor !== null) {
        amount = nextMinor;
        consumed[i] = true;
        consumed[i + 1] = true;
        break;
      }
    }
    const named = namedDateAt(rawTokens, i, defaultYear);
    if (named) {
      i += named.len - 1;
      continue;
    }
    const candidate = parseAmountToken(tok);
    if (candidate !== null && !isISODate(tok)) {
      amount = candidate;
      consumed[i] = true;
      break;
    }
  }

  if (amount === null || amount <= 0) return null;

  // 3. Detect date keywords (today, yesterday, tomorrow, ISO date, DD/MM)
  let date: ISODate = baseToday;
  for (let i = 0; i < rawTokens.length; i++) {
    if (consumed[i]) continue;
    const clean = rawTokens[i].toLowerCase().replace(/[.,;]+$/, '');
    if (clean === 'today' || clean === 'tdy') {
      date = baseToday;
      consumed[i] = true;
      break;
    }
    if (clean === 'yesterday' || clean === 'yday' || clean === 'ystd') {
      date = addDays(baseToday, -1);
      consumed[i] = true;
      break;
    }
    if (clean === 'tomorrow' || clean === 'tmrw') {
      date = addDays(baseToday, 1);
      consumed[i] = true;
      break;
    }
    if (isISODate(clean)) {
      date = clean;
      consumed[i] = true;
      break;
    }
    // DD/MM or DD/MM/YYYY
    const dm = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(clean);
    if (dm) {
      const d = Number(dm[1]);
      const m = Number(dm[2]);
      const y = dm[3]
        ? dm[3].length === 2
          ? 2000 + Number(dm[3])
          : Number(dm[3])
        : Number(baseToday.slice(0, 4));
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
        const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        if (isISODate(iso)) {
          date = iso;
          consumed[i] = true;
          break;
        }
      }
    }
    // "5 nov" / "nov 5" (optionally followed by a year)
    const named = namedDateAt(rawTokens, i, defaultYear);
    if (named && !rawTokens.slice(i, i + named.len).some((_, k) => consumed[i + k])) {
      date = named.iso;
      for (let k = 0; k < named.len; k++) consumed[i + k] = true;
      break;
    }
  }

  // "credit card" / "debit card" name a payment mode. Take them out before the kind loop, or the
  // word "credit" would turn a card purchase into income.
  let modeSlug: string | null = null;
  let modeId: UUID | null = null;
  for (let i = 0; i + 1 < rawTokens.length; i++) {
    if (consumed[i] || consumed[i + 1]) continue;
    const w = stripPunct(rawTokens[i]);
    if ((w === 'credit' || w === 'debit') && stripPunct(rawTokens[i + 1]) === 'card') {
      modeSlug = 'card';
      consumed[i] = true;
      consumed[i + 1] = true;
      break;
    }
  }

  // 4. Detect kind (income / expense / transfer)
  let kind: TransactionKind = 'expense';
  let kindExplicit = false;
  for (let i = 0; i < rawTokens.length; i++) {
    if (consumed[i]) continue;
    const clean = rawTokens[i].toLowerCase().replace(/[.,;]+$/, '');
    if (TRANSFER_WORDS.has(clean)) {
      kind = 'transfer';
      kindExplicit = true;
      consumed[i] = true;
      break;
    }
    if (INCOME_WORDS.has(clean)) {
      kind = 'income';
      kindExplicit = true;
      // Keep nouns like "salary", "refund", "cashback" if they are the only descriptive words left later
      if (clean === 'income' || clean === 'received' || clean === 'recvd' || clean === 'credited' || clean === 'credit' || clean === 'earned' || clean === 'got' || clean === 'inflow') {
        consumed[i] = true;
      }
      break;
    }
    if (EXPENSE_WORDS.has(clean)) {
      kind = 'expense';
      kindExplicit = true;
      if (clean !== 'for') {
        consumed[i] = true;
      }
      break;
    }
  }

  // 5. Detect payment mode (unless "credit card" / "debit card" already set it)
  for (let i = 0; i < rawTokens.length && modeSlug === null; i++) {
    if (consumed[i]) continue;
    const clean = stripPunct(rawTokens[i]);
    if (MODE_KEYWORDS[clean]) {
      modeSlug = MODE_KEYWORDS[clean];
      consumed[i] = true;
      break;
    }
  }

  if (ctx.modes && modeSlug) {
    const aliases: Record<string, string[]> = {
      card: ['debit_card', 'credit_card'],
      netbanking: ['net_banking'],
      bank: ['net_banking'],
    };
    const candidates = aliases[modeSlug] ?? [modeSlug];
    const matchedMode = ctx.modes.find((m) => !m.archived && (candidates.includes(m.key) || fold(m.name) === modeSlug));
    if (matchedMode) modeId = matchedMode.id;
  }

  // 6. Detect account hint / match user accounts
  let accountHint: string | null = null;
  let accountId: UUID | null = null;
  let toAccountId: UUID | null = null;
  const activeAccounts = (ctx.accounts ?? []).filter((a) => !a.archived);

  for (let i = 0; i < rawTokens.length; i++) {
    if (consumed[i]) continue;
    const clean = rawTokens[i].toLowerCase().replace(/[.,;]+$/, '');
    const matchedAcct = activeAccounts.find((a) => {
      const nameFold = fold(a.name);
      const instFold = fold(a.institution ?? '');
      const firstWord = nameFold.split(' ')[0];
      return (
        nameFold === clean ||
        (firstWord.length >= 3 && firstWord === clean) ||
        (instFold.length >= 3 && instFold.split(' ')[0] === clean) ||
        (a.last4 && a.last4 === clean)
      );
    });
    if (matchedAcct) {
      if (!accountId) {
        accountId = matchedAcct.id;
        accountHint = clean;
      } else if (kind === 'transfer' && !toAccountId && matchedAcct.id !== accountId) {
        toAccountId = matchedAcct.id;
      }
      consumed[i] = true;
      continue;
    }
    if (!accountHint && KNOWN_BANKS.has(clean)) {
      accountHint = clean;
      consumed[i] = true;
    }
  }

  // Fallback account resolution from mode or default account
  if (!accountId && activeAccounts.length > 0) {
    if (modeSlug === 'cash') {
      const cashAcct = activeAccounts.find((a) => a.type === 'cash' || fold(a.name).includes('cash'));
      if (cashAcct) accountId = cashAcct.id;
    }
    if (!accountId && modeId && ctx.modes) {
      const account = activeAccounts.find((a) => a.default_mode_id === modeId);
      if (account) accountId = account.id;
    }
    if (!accountId) {
      const def = activeAccounts.find((a) => a.id === ctx.defaultAccountId) ?? activeAccounts[0];
      if (def) accountId = def.id;
    }
  }

  // 7. Remaining words form the payee / note
  const remainingWords: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    if (consumed[i]) continue;
    remainingWords.push(rawTokens[i]);
  }

  // Trim leading/trailing filler prepositions ("on", "for", "at", "to", "from", "by", "via")
  while (remainingWords.length > 0 && FILLER_WORDS.has(remainingWords[0].toLowerCase())) {
    remainingWords.shift();
  }
  while (
    remainingWords.length > 0 &&
    FILLER_WORDS.has(remainingWords[remainingWords.length - 1].toLowerCase())
  ) {
    remainingWords.pop();
  }

  const rawPhrase = remainingWords.join(' ').trim();
  const note = rawPhrase;
  // Shorthand is commonly dictated or typed in lowercase. Make an all-lowercase
  // phrase readable while preserving deliberate mixed-case merchant names such
  // as "iPhone" or "PhonePe".
  const cleanedPhrase = cleanPayee(rawPhrase);
  let payee = cleanedPhrase === cleanedPhrase.toLowerCase() ? titleCase(cleanedPhrase) : cleanedPhrase;

  // 8. Resolve category & payee memory from context
  let categoryHint: string | null = null;
  let categoryId: UUID | null = null;

  if (ctx.payees && rawPhrase) {
    const phraseFold = fold(rawPhrase);
    const matchedPayee = ctx.payees.find((p) => {
      const pf = fold(p.name);
      if (pf && (pf === phraseFold || phraseFold.includes(pf))) return true;
      return (p.aliases ?? []).some((al) => {
        const af = fold(al);
        return af.length >= 2 && (af === phraseFold || phraseFold.includes(af));
      });
    });
    if (matchedPayee) {
      payee = matchedPayee.name;
      if (matchedPayee.category_id) categoryId = matchedPayee.category_id;
      if (!modeId && matchedPayee.mode_id) modeId = matchedPayee.mode_id;
    }
  }

  if (ctx.categories && !categoryId && rawPhrase) {
    const phraseFold = fold(rawPhrase);
    const wordsFold = phraseFold.split(' ').filter(Boolean);
    const activeCats = ctx.categories.filter((c) => !c.archived && c.parent_id !== null);
    const matchedCat = activeCats.find((c) => {
      const cf = fold(c.name);
      return cf === phraseFold || wordsFold.includes(cf) || c.system_key === phraseFold;
    });
    if (matchedCat) {
      categoryId = matchedCat.id;
      categoryHint = matchedCat.system_key;
      if (!kindExplicit && matchedCat.kind === 'income') {
        kind = 'income';
      }
    }
  }

  return {
    amount,
    kind,
    payee,
    note,
    date,
    tags,
    modeSlug,
    modeId,
    accountHint,
    accountId,
    toAccountId,
    categoryHint,
    categoryId,
  };
}
