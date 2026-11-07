// Deterministic deduplication keys and SHA-256 helpers for SMS, shortcut, and CSV imports.
// Pure TypeScript — zero I/O, zero globals, runs identically in browser, Vitest, and Deno.

import type { ISODate, Minor, Transaction, UUID } from './types.ts';
import { fold } from './text.ts';
import { localDateOf } from './dates.ts';

// Compact pure-JS SHA-256 implementation (FIPS 180-4) returning 64-char lowercase hex.
const K: number[] = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(n: number, x: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const totalLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(totalLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Int32Array(64);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getInt32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }

    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + h) | 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => (v >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Normalises raw SMS text (whitespace, case) and returns a 64-char SHA-256 hex digest.
 * Used so we never store raw bank SMS bodies on the server while keeping idempotency.
 */
export function smsHash(rawSms: string): string {
  const norm = rawSms.trim().replace(/\s+/g, ' ').toLowerCase();
  return sha256Hex(norm);
}

export interface DedupeInput {
  upiRef?: string | null;
  bankRef?: string | null;
  smsText?: string | null;
  accountId?: UUID | string | null;
  last4?: string | null;
  amount: Minor;
  direction?: 'debit' | 'credit' | 'expense' | 'income' | 'transfer';
  date: ISODate | string;
  payee?: string | null;
  note?: string | null;
  occurrence?: number;
}

function cleanRef(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const trimmed = ref.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return trimmed.length >= 6 ? trimmed.slice(0, 64) : null;
}

/**
 * Computes a deterministic deduplication key (max 200 chars):
 * 1. UPI reference -> `upi:<ref>`
 * 2. Bank/card reference -> `ref:<ref>`
 * 3. Composite fingerprint -> `fp:<sha256_24>` from `(account/last4, direction, amount, date, payee/note, occurrence)`
 */
export function dedupeKey(input: DedupeInput): string {
  const upi = cleanRef(input.upiRef);
  if (upi) return `upi:${upi}`;

  const ref = cleanRef(input.bankRef);
  if (ref) return `ref:${ref}`;

  const acctToken = (input.accountId || input.last4 || 'any').toString().trim().toLowerCase();
  const dir =
    input.direction === 'credit' || input.direction === 'income'
      ? 'cr'
      : input.direction === 'transfer'
        ? 'tr'
        : 'dr';
  const amt = Math.abs(Math.round(input.amount));
  const date = (input.date || '').slice(0, 10);
  const label = fold(input.payee || input.note || '');
  const occ = input.occurrence && input.occurrence > 1 ? `#${input.occurrence}` : '';
  const payload = `${acctToken}|${dir}|${amt}|${date}|${label}${occ}`;
  return `fp:${sha256Hex(payload).slice(0, 24)}`;
}

/**
 * Checks whether a candidate transaction matches any active existing transaction
 * either by exact `dedupe_key`, matching `meta.sms_hash`, or matching `(date, amount, kind, folded payee/note)`.
 */
export function isDuplicate(
  candidate: {
    dedupe_key?: string | null;
    sms_hash?: string | null;
    amount: Minor;
    date: ISODate;
    kind?: 'expense' | 'income' | 'transfer';
    account_id?: UUID | null;
    payee?: string | null;
    note?: string | null;
  },
  existing: Pick<
    Transaction,
    'dedupe_key' | 'meta' | 'amount' | 'occurred_at' | 'kind' | 'account_id' | 'payee' | 'note' | 'deleted_at'
  >[],
  timeZone = 'UTC',
): boolean {
  const candKey = candidate.dedupe_key || null;
  const candSmsHash = candidate.sms_hash || null;
  const candLabel = fold(candidate.payee || candidate.note || '');

  for (const row of existing) {
    if (row.deleted_at) continue;
    if (candKey && row.dedupe_key && row.dedupe_key === candKey) {
      return true;
    }
    const rowSmsHash = typeof row.meta?.sms_hash === 'string' ? row.meta.sms_hash : null;
    if (candSmsHash && rowSmsHash && candSmsHash === rowSmsHash) {
      return true;
    }
    // Content match on same date + same amount + same kind + non-empty folded payee/note
    if (
      localDateOf(row.occurred_at, timeZone) === candidate.date &&
      row.amount === candidate.amount &&
      (!candidate.kind || row.kind === candidate.kind) &&
      (!candidate.account_id || !row.account_id || row.account_id === candidate.account_id)
    ) {
      const rowLabel = fold(row.payee || row.note || '');
      if (candLabel && rowLabel && candLabel === rowLabel) {
        return true;
      }
    }
  }
  return false;
}
