// Indian bank, credit card, wallet, and UPI SMS parser.
// Pure TypeScript — never throws, never guesses direction, rejects OTPs/promos/reminders.

import type { Minor } from './types.ts';
import { cleanPayee } from './text.ts';

export interface SmsAccountHint {
  institution: string | null;
  type: 'bank' | 'credit_card' | 'wallet' | null;
  mode: 'upi' | 'card' | 'netbanking' | 'bank' | null;
}

export interface ParsedSms {
  amount: Minor;
  direction: 'debit' | 'credit';
  last4: string | null;
  merchant: string | null;
  vpa: string | null;
  ref: string | null;
  balance: Minor | null;
  accountHint: SmsAccountHint;
}

// Patterns that immediately disqualify an SMS from being a real completed transaction.
const REJECT_PATTERNS: RegExp[] = [
  /\b(?:verification\s+code|auth\s+code|security\s+code)\b/i,
  /\b(?:pre[\s-]*approved|apply\s+now|avail\s+now|click\s+here|t&c\s+apply|offer\s+valid|win\s+(?:up\s+to|rs|inr)|get\s+(?:flat|up\s+to)\s+(?:rs|inr|₹)|eligible\s+for\s+(?:a\s+)?(?:loan|credit|limit)|upgrade\s+your\s+card|instant\s+loan|personal\s+loan\s+of|cashback\s+offer|discount\s+up\s+to)\b/i,
  /\b(?:total\s+(?:amt|amount)\s+due|min(?:imum)?\s+(?:amt|amount)\s+due|bill\s+is\s+due|payment\s+is\s+due|statement\s+(?:for|of|is\s+generated|generated)|due\s+date\s+is|pay\s+by\s+\d|avoid\s+late\s+fee)\b/i,
  /\b(?:will\s+be\s+(?:debited|deducted|processed)|scheduled\s+for\s+debit|upcoming\s+(?:emi|debit|mandate)|mandate\s+(?:for|of)\s+.*\b(?:registered|created|set\s+up|approved)|please\s+maintain\s+sufficient\s+balance)\b/i,
  /\b(?:transaction\s+(?:failed|declined)|was\s+declined|declined\s+due\s+to|could\s+not\s+be\s+processed|failed\s+due\s+to|unsuccessful|insufficient\s+(?:funds|balance)|incorrect\s+pin)\b/i,
  /\b(?:reward\s+points?\s+(?:earned|credited|expiring)|redeem\s+your\s+\d+\s+points)\b/i,
];

// An OTP message *is* the code ("123456 is your OTP", "OTP is 123456", "use OTP 1234 to ..."); a
// real debit alert that merely ends with "Do not share OTP" is a transaction. The code wording
// only disqualifies a message that has no completed-transaction phrasing.
const OTP_WORD = /\b(?:otp|one[\s-]*time[\s-]*password)\b/i;
const OTP_CODE_FORM =
  /\b(?:otp|one[\s-]*time[\s-]*password)\s*(?:is|:|-|=)?\s*\d{4,8}\b|\b\d{4,8}\s+is\s+(?:your|the|an?)\b[^.]{0,30}\b(?:otp|one[\s-]*time[\s-]*password)\b|\bis\s+(?:your|the)\s+(?:otp|one[\s-]*time[\s-]*password)\b|\b(?:use|enter)\s+(?:the\s+)?(?:otp|one[\s-]*time[\s-]*password)\b/i;
const COMPLETED_TXN = /\b(?:debited|credited|deducted|withdrawn)\b/i;
const ANY_TXN_VERB = /\b(?:debited|credited|deducted|withdrawn|spent|sent|paid|received|transferred|trf)\b/i;

function isOtpMessage(text: string): boolean {
  if (!OTP_WORD.test(text)) return false;
  // "123456 is your OTP ... Rs 500 debited" is still an OTP prompt only when nothing completed.
  if (OTP_CODE_FORM.test(text)) return !COMPLETED_TXN.test(text);
  // A bare mention ("Do not share OTP with anyone") only matters when no transaction verb is present.
  return !ANY_TXN_VERB.test(text);
}

const INSTITUTIONS: Array<{ pattern: RegExp; name: string; defaultType?: 'bank' | 'credit_card' | 'wallet' }> = [
  { pattern: /\bhdfc\s+bank\b|\bhdfc\b/i, name: 'HDFC' },
  { pattern: /\bsbi\s+card\b/i, name: 'SBI Card', defaultType: 'credit_card' },
  { pattern: /\bsbi\b|\bstate\s+bank\s+of\s+india\b/i, name: 'SBI' },
  { pattern: /\bicici\s+bank\b|\bicici\b/i, name: 'ICICI' },
  { pattern: /\baxis\s+bank\b|\baxis\b/i, name: 'Axis' },
  { pattern: /\bkotak\s+mahindra\b|\bkotak\b/i, name: 'Kotak' },
  { pattern: /\bidfc\s+first\b|\bidfc\b/i, name: 'IDFC First' },
  { pattern: /\bindusind\b/i, name: 'IndusInd' },
  { pattern: /\byes\s+bank\b/i, name: 'Yes Bank' },
  { pattern: /\bfederal\s+bank\b/i, name: 'Federal Bank' },
  { pattern: /\bcanara\s+bank\b/i, name: 'Canara Bank' },
  { pattern: /\bpunjab\s+national\s+bank\b|\bpnb\b/i, name: 'PNB' },
  { pattern: /\bbank\s+of\s+baroda\b|\bbob\b/i, name: 'Bank of Baroda' },
  { pattern: /\bunion\s+bank\b/i, name: 'Union Bank' },
  { pattern: /\bonecard\b/i, name: 'OneCard', defaultType: 'credit_card' },
  { pattern: /\bamex\b|\bamerican\s+express\b/i, name: 'Amex', defaultType: 'credit_card' },
  { pattern: /\brbl\s+bank\b|\brbl\b/i, name: 'RBL' },
  { pattern: /\bau\s+small\s+finance\b|\bau\s+bank\b/i, name: 'AU Bank' },
  { pattern: /\bstandard\s+chartered\b/i, name: 'Standard Chartered' },
  { pattern: /\bhsbc\b/i, name: 'HSBC' },
  { pattern: /\bciti(?:bank)?\b/i, name: 'Citi' },
  { pattern: /\bpaytm\s+wallet\b/i, name: 'Paytm', defaultType: 'wallet' },
  { pattern: /\bpaytm\b/i, name: 'Paytm' },
  { pattern: /\bamazon\s+pay\b/i, name: 'Amazon Pay', defaultType: 'wallet' },
  { pattern: /\bphonepe\b/i, name: 'PhonePe' },
  { pattern: /\bgpay\b|\bgoogle\s+pay\b/i, name: 'GPay' },
];

function parseAmountToken(raw: string): Minor | null {
  const cleaned = raw.replace(/[,_\s]/g, '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}

/**
 * Extracts the primary transaction amount in paise (Minor).
 * Prefers amounts near debit/credit/spent/sent/received verbs or currency prefixes (`Rs.`, `INR`, `₹`).
 */
function extractTransactionAmount(text: string): Minor | null {
  // Strip out balance / limit / ref clauses so we never confuse balance with transaction amount.
  const withoutBalance = text
    .replace(
      /\b(?:avl\.?\s*(?:bal(?:ance)?|lmt|limit)|available\s+(?:bal(?:ance)?|limit)|bal(?:ance)?\s*(?:is|:)|curr(?:ent)?\s*bal(?:ance)?|clear\s+bal(?:ance)?|tot(?:al)?\s+limit|credit\s+limit)[^.;\n]*/gi,
      ' ',
    )
    .replace(/\b(?:upi\s*ref|ref\s*(?:no)?|utr|rrn|txn\s*id)[:\s#-]*\d{6,}/gi, ' ');

  // 1. Verb + amount, with or without a currency prefix (SBI "debited by 250.0"). A number that is
  // really a date ("debited 07-11-26", "debited 07 Nov") is never an amount, and an amount that
  // carries a currency prefix beats a bare number from another part of the message.
  const verbRe =
    /\b(?:debited|credited|spent|sent|paid|received|withdrawn|deducted|trf)\s+(?:by|with|for|of)?\s*((?:rs\.?|inr|₹)\s*)?([0-9][0-9,]*(?:\.[0-9]{1,2})?)(?![-/.]\d)(?!\s*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b)\b/gi;
  let verbBare: Minor | null = null;
  for (const m of withoutBalance.matchAll(verbRe)) {
    const minor = parseAmountToken(m[2]);
    if (!minor) continue;
    if (m[1]) return minor;
    if (verbBare === null) verbBare = minor;
  }

  // 2. Currency prefix + amount (e.g. "Rs. 240.00", "INR 1,250.50", "₹450")
  const currencyMatch = /(?:₹|\brs\.?|\binr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b/i.exec(withoutBalance);
  if (currencyMatch) {
    const minor = parseAmountToken(currencyMatch[1]);
    if (minor) return minor;
  }

  // 3. Amount + currency suffix
  const suffixMatch = /\b([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:₹|\brs\.?|\binr)\b/i.exec(withoutBalance);
  if (suffixMatch) {
    const minor = parseAmountToken(suffixMatch[1]);
    if (minor) return minor;
  }

  return verbBare;
}

/**
 * Extracts available bank balance (not credit card available limit) in paise if present.
 */
function extractBalance(text: string): Minor | null {
  const balMatch =
    /\b(?:avl\.?\s*bal(?:ance)?|available\s+bal(?:ance)?|updated\s+bal(?:ance)?|bal(?:ance)?\s*(?:is|:)|ac\s+bal(?:ance)?|a\/c\s+bal(?:ance)?)\s*[:=-]?\s*(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i.exec(
      text,
    );
  if (!balMatch) return null;
  return parseAmountToken(balMatch[1]);
}

/**
 * Determines whether the SMS represents a debit or a credit for the user's own account/card.
 * Handles dual-verb messages like ICICI's "Acct XX123 debited for Rs 380.00; SWIGGY credited."
 */
function detectDirection(rawText: string): 'debit' | 'credit' | null {
  // "…credited to beneficiary A/c", "credited to the payee/merchant", "credited to A/c of X" describe
  // the *other* side of the payment, never the owner's account. Drop those clauses before deciding.
  const text = rawText.replace(
    /[,;.]?\s*(?:and\s+|is\s+)?(?:will\s+be\s+)?credited\s+to\s+(?:the\s+)?(?:beneficiary|payee|merchant|receiver|recipient|a\/c\s+of|acct?\s+of|account\s+of)\b[^.;\n]*/gi,
    ' ',
  );
  // Explicit ICICI / HDFC / SBI dual-clause patterns where user's account is debited first and beneficiary is credited:
  if (
    /\b(?:acct?|a\/c|account|card|wallet)\b[^.;\n]{0,40}\b(?:is\s+)?(?:debited|spent|deducted)\b/i.test(text)
  ) {
    return 'debit';
  }
  if (
    /\b(?:debited|deducted)\s+from\s+(?:your\s+)?(?:acct?|a\/c|account|card|wallet)/i.test(text)
  ) {
    return 'debit';
  }
  // Money arriving by transfer: "Rs 500 transferred to your A/c XX1234 from ROHAN", "sent to your
  // a/c by Rahul", "transferred Rs 2,000 into your account". Checked before the outgoing forms below,
  // which would otherwise read "transferred to" as money leaving.
  if (
    /\b(?:transferred|transfer|trf|sent|remitted|deposited)\b[^.;\n]{0,40}?\b(?:to|in|into)\s+(?:your|ur)\s+(?:[\w.]+\s+){0,3}?(?:acct?|a\/c|account|wallet|card)\b/i.test(text)
  ) {
    return 'credit';
  }
  // Money leaving the owner's account by transfer: "transferred from A/c XX1234 to X",
  // "trf to X", "Rs 500 sent/transferred ...". "transferred from ROHAN" (incoming) is not matched.
  if (
    /\b(?:transferred|transfer|trf|sent|paid|remitted)\b[^.;\n]{0,60}\bfrom\s+(?:your\s+|my\s+)?(?:acct?|a\/c|account|card|wallet)\b/i.test(text) ||
    /\b(?:transferred|trf)\s+(?:rs\.?|inr|₹|\d)/i.test(text) ||
    /\b(?:transferred|trf|sent)\s+to\s+(?!(?:your|ur)\b)/i.test(text)
  ) {
    if (!/\b(?:received|credited)\b[^.;\n]{0,60}\b(?:your|my)\s+(?:acct?|a\/c|account|wallet)\b/i.test(text)) return 'debit';
  }
  if (
    /\b(?:acct?|a\/c|account|wallet)\b[^.;\n]{0,40}\b(?:is\s+)?credited\b/i.test(text) ||
    /\bcredited\s+(?:to|in|into)\s+(?:your\s+)?(?:acct?|a\/c|account|wallet)/i.test(text)
  ) {
    return 'credit';
  }
  if (/\b(?:received\s+(?:rs\.?|inr|₹|\d)|money\s+received|refund\s+of\s+(?:rs\.?|inr|₹|\d).*credited)/i.test(text)) {
    return 'credit';
  }
  if (
    /\b(?:sent\s+(?:rs\.?|inr|₹|\d)|spent\s+(?:on|using|via|rs\.?|inr|₹)|paid\s+(?:to|rs\.?|inr|₹)|withdrawn\s+(?:from|at)|used\s+for\s+(?:rs\.?|inr|₹)|purchase\s+of\s+(?:rs\.?|inr|₹))\b/i.test(
      text,
    )
  ) {
    return 'debit';
  }
  // Some card issuers phrase a completed purchase as "Thank you for using ... Card
  // ... for Rs ..." without any debit/spend verb.  The card + paid amount makes this
  // unambiguous, while the reject list above still excludes declined/promotional SMS.
  if (
    /\b(?:thank\s+you\s+for\s+)?using\b[^.;\n]{0,80}\b(?:debit\s+|credit\s+)?card\b[^.;\n]{0,60}\bfor\s+(?:a\s+)?(?:purchase\s+)?(?:worth\s+)?(?:rs\.?|inr|₹|\d)/i.test(
      text,
    )
  ) {
    return 'debit';
  }

  // Check single-verb presence when only one of debit/credit appears
  const hasDebit = /\b(?:debited|spent|withdrawn|deducted|paid|sent)\b/i.test(text);
  const hasCredit = /\b(?:credited|received|deposited)\b/i.test(text);

  if (hasDebit && !hasCredit) return 'debit';
  // A credit word is only trusted when it is bound to the owner's own account/card/wallet.
  // "credited" floating in a clause about someone else is not evidence the owner was paid.
  if (hasCredit && !hasDebit) return ownerBound(text) ? 'credit' : null;

  // If both appear (e.g. "Rs 500 debited ... and credited to ..."), look at which appears first or with "from"
  if (hasDebit && hasCredit) {
    const debitIdx = text.search(/\b(?:debited|spent|sent|paid|withdrawn|deducted)\b/i);
    const creditIdx = text.search(/\b(?:credited|received|deposited)\b/i);
    if (debitIdx >= 0 && creditIdx >= 0) {
      if (debitIdx < creditIdx) return 'debit';
      return ownerBound(text) ? 'credit' : null;
    }
  }

  return null;
}

/** True when the text ties the money to the owner's own account, card or wallet. */
function ownerBound(text: string): boolean {
  return (
    /\b(?:your|ur)\s+(?:\w+\s+)?(?:acct?|a\/c|account|wallet|card)\b/i.test(text) ||
    /\b(?:acct?|a\/?c|account|wallet|card)\b[^.;\n]{0,30}?(?:[xX*#]+\s?|ending\s+(?:in\s+|with\s+)?|no\.?\s*)\d{3,4}\b/i.test(text) ||
    /(?:^|[^A-Za-z0-9])[xX*]{2,}\d{3,4}\b/.test(text) ||
    /\bcredited\s+(?:to|in|into)\s+(?:your\s+)?(?:acct?|a\/c|account|wallet)/i.test(text)
  );
}

/**
 * Extracts 3 or 4 digit account/card suffix (normalised to up to 4 digits).
 */
function extractLast4(text: string): string | null {
  const patterns: RegExp[] = [
    /\b(?:a\/c|a\.?c\.?|acc(?:t)?|account|card)\s*(?:no\.?|number|ending(?:\s+with|\s+in)?)?\s*(?:[xX*#.-]+|\bxx+)?(\d{3,4})\b/i,
    /\b(?:card|a\/c|a\.?c\.?|acc(?:t)?)\s+ending\s+(?:with\s+|in\s+)?(\d{4})\b/i,
    /\bending(?:\s+(?:with|in))?\s+(?:[xX*#.-]+)?(\d{3,4})\b/i,
    /\b(?:[xX*]{2,})(\d{3,4})\b/,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m && m[1]) {
      return m[1].slice(-4);
    }
  }
  return null;
}

/**
 * Extracts UPI VPA handle (e.g., `swiggy@axisbank`, `merchant.paytm@paytm`).
 */
function extractVpa(text: string): string | null {
  const m = /\b([a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,31})\b/.exec(text);
  if (!m) return null;
  const vpa = m[1].replace(/[.,;:)(\]]+$/, '').toLowerCase();
  return vpa;
}

/**
 * Extracts 12-digit UPI reference / RRN or explicit bank/IMPS/NEFT reference number.
 */
function extractRef(text: string): string | null {
  // 1. Explicit UPI/Ref/UTR/RRN label
  const labeled =
    /\b(?:upi\s*(?:ref(?:\s*no\.?)?|id|txn\s*id)?|ref(?:\s*no\.?)?|rrn|utr|imps\s*ref|neft\s*ref)\s*[:.#=-]?\s*([A-Za-z0-9]{8,22})\b/i.exec(
      text,
    );
  if (labeled && /\d{6,}/.test(labeled[1])) {
    return labeled[1];
  }

  // 2. Slash-delimited UPI string: `UPI/431299887766/...` or `UPI-431299887766-...`
  const slashUpi = /\bUPI\/(?:(?:CR|DR|P2M|P2A|P2P)\/)?(\d{12})\b/i.exec(text);
  if (slashUpi) return slashUpi[1];

  // 3. Standalone 12-digit number when UPI is mentioned in the SMS
  if (/\bupi\b/i.test(text)) {
    const twelve = /\b(\d{12})\b/.exec(text);
    if (twelve) return twelve[1];
  }

  return null;
}

const NOISE_MERCHANT_TAIL =
  /\s+(?:on\s+\d{1,2}[-/\sA-Za-z]+\d{2,4}.*|via\s+.*|ref\b.*|upi\b.*|avl\b.*|bal\b.*|not\s+you.*|if\s+not.*|call\s+\d+.*|sms\s+block.*)$/i;

/** Keep display labels readable when a bank sends a lower-case VPA handle. */
function displayMerchant(value: string): string {
  const cleaned = cleanPayee(value);
  if (!cleaned || cleaned !== cleaned.toLowerCase()) return cleaned;
  return cleaned.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function sanitizeMerchantCandidate(raw: string): string | null {
  let s = raw
    .replace(NOISE_MERCHANT_TAIL, '')
    .replace(/^[\s:.-]+|[\s:.,;)-]+$/g, '')
    .trim();
  if (!s) return null;

  // If it's a VPA, extract the handle prefix before `@` if meaningful
  if (s.includes('@')) {
    const prefix = s.split('@')[0].replace(/[._-]+/g, ' ').trim();
    if (prefix && !/^\d+$/.test(prefix)) {
      s = prefix;
    } else {
      return s.toLowerCase();
    }
  }

  // Strip trailing date tokens like "on 07-11-26" or "07Nov26"
  s = s
    .replace(/\b(?:on|dated?)\s+\d{1,2}[-/A-Za-z0-9]+$/i, '')
    .replace(/\b(?:credited|debited)\b$/i, '')
    .trim();

  const cleaned = displayMerchant(s);
  if (!cleaned || cleaned.length < 2) return null;
  if (/^(?:upi|imps|neft|rtgs|pos|atm|self|account|a\/c|acct|user|customer|bank|inr|rs)$/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function extractMerchant(text: string, vpa: string | null): string | null {
  // 1. ICICI pattern: `; MERCHANT credited.`
  const iciciMatch = /;\s*([A-Za-z0-9][A-Za-z0-9 &.'_-]{1,40}?)\s+credited\b/i.exec(text);
  if (iciciMatch) {
    const m = sanitizeMerchantCandidate(iciciMatch[1]);
    if (m) return m;
  }

  // 2. Slash-delimited UPI: `UPI/431299887766/MERCHANT` or
  // `UPI/DR/431299887766/MERCHANT/BANK`.  Keep the operation marker and
  // reference mandatory as a pair, otherwise the optional groups can backtrack
  // and incorrectly return `P2M` as the merchant.
  const upiSlash = /\bUPI\/(?:(?:CR|DR|P2M|P2A|P2P)\/\d{9,14}\/|\d{9,14}\/)([A-Za-z][A-Za-z0-9 ._-]{1,35}?)(?=\/|[.;](?:\s|$)|\s+(?:on\s+\d|via\b|ref\b|avl\b|bal\b|not\s+you|if\s+not|call\s+\d)|$)/i.exec(
    text,
  );
  if (upiSlash) {
    const m = sanitizeMerchantCandidate(upiSlash[1]);
    if (m) return m;
  }

  // 3. `trf to MERCHANT Refno` (SBI) or `transfer to MERCHANT`
  const trfTo = /\b(?:trf|transfer(?:red)?)\s+to\s+([A-Za-z0-9][A-Za-z0-9 &.'@_-]{1,40}?)(?=\s+(?:ref|upi|on|avl|bal|\.)|$)/i.exec(
    text,
  );
  if (trfTo) {
    const m = sanitizeMerchantCandidate(trfTo[1]);
    if (m) return m;
  }

  // 4. `at MERCHANT` (Cards / POS / Axis / HDFC / ICICI / Kotak)
  const atMatch =
    /\bat\s+([A-Za-z0-9][A-Za-z0-9 &.'*_-]{1,42}?)(?=\s+(?:on\s+\d|via\b|ref\b|upi\b|avl\b|curr\b|bal\b|not\s+you)|[.;]|$)/i.exec(
      text,
    );
  if (atMatch) {
    const m = sanitizeMerchantCandidate(atMatch[1]);
    if (m) return m;
  }

  // 5. `to MERCHANT` (Sent Rs.X ... to MERCHANT / Paid to MERCHANT)
  const toMatch =
    /\b(?:to|towards)\s+(?:vpa\s+)?([A-Za-z0-9][A-Za-z0-9 &.'@_-]{1,42}?)(?=\s+(?:on\s+\d|via\b|ref\b|upi\b|avl\b|bal\b|from\b)|[.;]|$)/i.exec(
      text,
    );
  if (toMatch && !/\b(?:your\s+)?(?:a\/c|a\.?c\.?|acct?|account|card|wallet)\b/i.test(toMatch[1])) {
    const m = sanitizeMerchantCandidate(toMatch[1]);
    if (m) return m;
  }

  // 6. `from MERCHANT` (when credited/received: `from ROHAN SHARMA`,
  // `by NEFT from ACME CORP`).  Match `from` separately before a generic `by`
  // clause so the latter cannot swallow "NEFT from ACME" as a non-merchant.
  const fromMatch =
    /\bfrom\s+(?:vpa\s+)?([A-Za-z0-9][A-Za-z0-9 &.'@_-]{1,42}?)(?=\s+(?:on\s+\d|via\b|ref\b|upi\b|avl\b|bal\b|in\s+your|to\s+your)|[.;]|$)/i.exec(
      text,
    );
  if (fromMatch && !/\b(?:a\/c|a\.?c\.?|acct?|account|card|wallet|bank|neft|imps|rtgs|upi)\b/i.test(fromMatch[1])) {
    const m = sanitizeMerchantCandidate(fromMatch[1]);
    if (m) return m;
  }

  const byMatch =
    /\bby\s+(?:vpa\s+)?([A-Za-z0-9][A-Za-z0-9 &.'@_-]{1,42}?)(?=\s+(?:on\s+\d|via\b|ref\b|upi\b|avl\b|bal\b|in\s+your|to\s+your)|[.;]|$)/i.exec(
      text,
    );
  if (byMatch && !/\b(?:a\/c|a\.?c\.?|acct?|account|card|wallet|bank|neft|imps|rtgs|upi)\b/i.test(byMatch[1])) {
    const m = sanitizeMerchantCandidate(byMatch[1]);
    if (m) return m;
  }

  // 7. `Info: ...` or `Towards ...`
  const infoMatch = /\binfo\s*[:=-]\s*(?:upi[/:-]\d+[/:-])?([A-Za-z0-9][A-Za-z0-9 &.'_-]{1,36})/i.exec(text);
  if (infoMatch) {
    const m = sanitizeMerchantCandidate(infoMatch[1]);
    if (m) return m;
  }

  // 8. Fallback to VPA user prefix if present
  if (vpa) {
    const prefix = vpa.split('@')[0].replace(/[._-]+/g, ' ').trim();
    if (prefix && !/^\d+$/.test(prefix)) {
      return displayMerchant(prefix);
    }
  }

  return null;
}

function detectAccountHint(text: string, vpa: string | null): SmsAccountHint {
  let institution: string | null = null;
  let type: 'bank' | 'credit_card' | 'wallet' | null = null;

  let earliestInstitutionIndex = Number.POSITIVE_INFINITY;
  for (const inst of INSTITUTIONS) {
    const index = text.search(inst.pattern);
    if (index >= 0 && index < earliestInstitutionIndex) {
      earliestInstitutionIndex = index;
      institution = inst.name;
      if (inst.defaultType) type = inst.defaultType;
    }
  }

  // A few compact SMS templates identify only the VPA handle. This is a
  // fallback, never allowed to override the bank named in the transaction.
  if (!institution && vpa) {
    const handle = vpa.split('@')[1] ?? '';
    const providers: Array<[RegExp, string]> = [
      [/hdfc/i, 'HDFC'],
      [/sbi/i, 'SBI'],
      [/icici/i, 'ICICI'],
      [/axis/i, 'Axis'],
      [/kotak/i, 'Kotak'],
      [/idfc/i, 'IDFC First'],
      [/indusind/i, 'IndusInd'],
      [/yesbank/i, 'Yes Bank'],
      [/federal/i, 'Federal Bank'],
      [/canara/i, 'Canara Bank'],
      [/paytm/i, 'Paytm'],
      [/phonepe/i, 'PhonePe'],
    ];
    const provider = providers.find(([pattern]) => pattern.test(handle));
    institution = provider?.[1] ?? null;
  }

  if (/\b(?:credit\s+card|cc\s+xx|card\s+(?:ending|no\.?|xx|\*)|avl\s*lmt|available\s+limit|spent\s+on\s+.*card)\b/i.test(text)) {
    type = 'credit_card';
  } else if (/\bwallet\b/i.test(text)) {
    type = 'wallet';
  } else if (/\b(?:a\/c|acct?|account|savings|current)\b/i.test(text)) {
    type = type ?? 'bank';
  }

  let mode: 'upi' | 'card' | 'netbanking' | 'bank' | null = null;
  if (/\bupi\b/i.test(text) || vpa !== null) {
    mode = 'upi';
  } else if (/\b(?:neft|rtgs|imps|net\s*banking)\b/i.test(text)) {
    mode = 'netbanking';
  } else if (type === 'credit_card' || /\b(?:pos|card|swipe|contactless)\b/i.test(text)) {
    mode = 'card';
  } else if (type === 'bank') {
    mode = 'bank';
  }

  return { institution, type, mode };
}

/**
 * Parses an Indian bank, credit card, wallet, or UPI transaction SMS.
 * Returns `null` if the SMS is promotional, an OTP, a bill/statement reminder,
 * a failed transaction, or lacks a clear amount and direction.
 */
export function parseSms(text: string): ParsedSms | null {
  try {
    if (typeof text !== 'string') return null;
    const trimmed = text.trim();
    if (trimmed.length < 10 || trimmed.length > 2000) return null;

    if (isOtpMessage(trimmed)) return null;
    for (const rejectRe of REJECT_PATTERNS) {
      if (rejectRe.test(trimmed)) return null;
    }

    const direction = detectDirection(trimmed);
    if (!direction) return null;

    const amount = extractTransactionAmount(trimmed);
    if (!amount || amount <= 0) return null;

    const last4 = extractLast4(trimmed);
    const vpa = extractVpa(trimmed);
    const ref = extractRef(trimmed);
    const balance = extractBalance(trimmed);
    const merchant = extractMerchant(trimmed, vpa);
    const accountHint = detectAccountHint(trimmed, vpa);

    // Require at least one banking/payment signal so random prose with numbers isn't parsed as SMS
    const hasBankingSignal =
      last4 !== null ||
      vpa !== null ||
      ref !== null ||
      accountHint.institution !== null ||
      accountHint.mode !== null ||
      /\b(?:a\/c|acct?|account|card|upi|neft|imps|rtgs|debited|credited|rs\.?|inr|₹)\b/i.test(trimmed);

    if (!hasBankingSignal) return null;

    return {
      amount,
      direction,
      last4,
      merchant,
      vpa,
      ref,
      balance,
      accountHint,
    };
  } catch {
    return null;
  }
}
