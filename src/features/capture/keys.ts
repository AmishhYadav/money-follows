// Shortcut key creation, server registration, and local capture helpers.

import { supabase } from '@/data/supabase';
import { SUPABASE_URL } from '@/config';
import { useDB, put, patch, newId } from '@/data/store';
import { sha256Hex, smsHash } from '@core/dedupe';
import { parseQuickText } from '@core/quicktext';
import { parseSms } from '@core/sms';
import { applyRules, matchPayeeMemory } from '@core/rules';
import { fold } from '@core/text';
import { convert, lookupFallbackRate } from '@core/money';
import { todayISO } from '@core/dates';
import type { Account, Currency, LocalDate, PaymentMode, Transaction, UUID } from '@core/types';

const STORAGE_KEY = 'mf:shortcut';

export interface StoredShortcutKey {
  key: string;
  hash: string;
  createdAt: string;
}

export function readStoredShortcutKey(): StoredShortcutKey | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredShortcutKey;
    return parsed?.key?.startsWith('mfs_') && parsed.hash ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredShortcutKey(entry: StoredShortcutKey | null): void {
  try {
    if (entry) localStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Browser storage can be unavailable in private browsing; in-memory use still works.
  }
}

/**
 * Forget the shortcut key kept on this device. Call it on sign-out and on Delete all data, so the
 * next person (or the next account) on this browser never sees the previous owner's key.
 */
export function clearShortcutKey(): void {
  writeStoredShortcutKey(null);
}

function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Insert the new hash first, then delete the older ones: if the insert fails the existing key
 * keeps working instead of leaving the owner with no key at all.
 */
async function saveShortcutHashOnServer(hash: string): Promise<void> {
  const userId = useDB.getState().userId;
  if (!userId) return;
  const { data: inserted, error: insertError } = await supabase
    .from('access_tokens')
    .insert({
      user_id: userId,
      kind: 'shortcut',
      label: 'Apple Shortcuts',
      token_hash: hash,
    })
    .select('id')
    .single();
  if (insertError) throw insertError;
  const { error: deleteError } = await supabase
    .from('access_tokens')
    .delete()
    .eq('user_id', userId)
    .eq('kind', 'shortcut')
    .neq('id', (inserted as { id: string }).id);
  // The new key already works. An old key we failed to delete is worth reporting, not hiding.
  if (deleteError) throw deleteError;
}

/** Shows the raw key once and stores only its SHA-256 digest in the owner's access_tokens rows. */
export async function generateShortcutKey(): Promise<StoredShortcutKey> {
  const key = `mfs_${randomHex(20)}`;
  const entry = { key, hash: sha256Hex(key), createdAt: new Date().toISOString() };
  await saveShortcutHashOnServer(entry.hash);
  writeStoredShortcutKey(entry);
  return entry;
}

export async function ensureShortcutKey(): Promise<StoredShortcutKey> {
  const existing = readStoredShortcutKey();
  if (existing) return existing;
  return generateShortcutKey();
}

export async function revokeShortcutKey(): Promise<void> {
  writeStoredShortcutKey(null);
  const userId = useDB.getState().userId;
  if (!userId) return;
  const { error } = await supabase.from('access_tokens').delete().eq('user_id', userId).eq('kind', 'shortcut');
  if (error) throw error;
}

export function apiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL as string | undefined;
  if (configured) return configured.replace(/\/$/, '');
  return `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/api`;
}

export function captureEndpointUrls(): { textUrl: string; smsUrl: string; summaryUrl: string } {
  const base = apiBaseUrl();
  return {
    textUrl: `${base}/capture/text`,
    smsUrl: `${base}/capture/sms`,
    summaryUrl: `${base}/capture/summary?format=text`,
  };
}

function localNoon(date: LocalDate, timeZone: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, day, 12);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess));
  const p = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
  const displayedAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return new Date(guess - (displayedAsUtc - guess)).toISOString();
}

function liveRows<K extends 'accounts' | 'categories' | 'payment_modes' | 'payees' | 'rules' | 'transactions'>(table: K) {
  return Object.values(useDB.getState().rows[table]).filter((row) => !row.deleted_at);
}

/** What a capture did: a new inbox row, an already-logged duplicate (with the row it matched), or nothing to read. */
export type CaptureOutcome =
  | { status: 'created'; txn: Transaction }
  | { status: 'duplicate'; txn: Transaction }
  | { status: 'unreadable' };

/** Same quick text again within this window is a retry, not a second purchase. */
export const TEXT_RETRY_WINDOW_MS = 2 * 60 * 1000;

function recordLocalCapture(fields: {
  kind: 'expense' | 'income' | 'transfer';
  amount: number;
  date: LocalDate;
  accountId: UUID | null;
  toAccountId?: UUID | null;
  categoryId: UUID | null;
  modeId: UUID | null;
  payee: string;
  payeeId: UUID | null;
  note: string;
  tags: string[];
  source: 'shortcut' | 'sms';
  dedupeKey: string;
  meta: Record<string, unknown>;
  needsReview?: boolean;
  /** Finds the live row this capture repeats, or null. Content alone never counts. */
  findRepeat: (existing: Transaction[]) => Transaction | null;
}): CaptureOutcome {
  const state = useDB.getState();
  const userId = state.userId ?? state.profile?.id;
  if (!userId) return { status: 'unreadable' };
  const repeat = fields.findRepeat(liveRows('transactions'));
  if (repeat) return { status: 'duplicate', txn: repeat };
  const now = new Date().toISOString();
  const baseCurrency = (state.profile?.base_currency ?? 'INR') as Currency;
  const acct = fields.accountId ? state.rows.accounts[fields.accountId] : undefined;
  const currency = (acct?.currency ?? baseCurrency) as Currency;
  const isBase = currency.toUpperCase() === baseCurrency.toUpperCase();
  const fx_rate = isBase ? 1 : (lookupFallbackRate(currency, baseCurrency) ?? 1);
  const amount_base = isBase ? fields.amount : convert(fields.amount, fx_rate, currency, baseCurrency);
  const toAcct = fields.toAccountId ? state.rows.accounts[fields.toAccountId] : undefined;
  const to_amount =
    fields.toAccountId && acct && toAcct && acct.currency !== toAcct.currency
      ? convert(fields.amount, lookupFallbackRate(currency, toAcct.currency) ?? 1, currency, toAcct.currency)
      : null;
  const txn: Transaction = {
    id: newId(),
    user_id: userId,
    deleted_at: null,
    kind: fields.kind,
    amount: fields.amount,
    currency,
    fx_rate,
    amount_base,
    account_id: fields.accountId,
    to_account_id: fields.toAccountId ?? null,
    to_amount,
    category_id: fields.categoryId,
    payee_id: fields.payeeId,
    payee: fields.payee || 'Entry',
    mode_id: fields.modeId,
    occurred_at: localNoon(fields.date, state.profile?.timezone ?? 'UTC'),
    note: fields.note,
    tags: fields.tags,
    status: 'cleared',
    needs_review: fields.needsReview ?? true,
    source: fields.source,
    recurring_id: null,
    goal_id: null,
    group_id: null,
    paid_by_person_id: null,
    my_share: null,
    exclude_from_budget: false,
    dedupe_key: fields.dedupeKey,
    meta: fields.meta,
    created_at: now,
    updated_at: now,
  };
  put('transactions', txn);
  return { status: 'created', txn };
}

function incrementMatchedRules(ids: UUID[]): void {
  const rules = useDB.getState().rows.rules;
  for (const id of ids) {
    const rule = rules[id];
    if (rule && !rule.deleted_at) patch('rules', id, { applied_count: rule.applied_count + 1 });
  }
}

export function captureQuickText(rawText: string): CaptureOutcome {
  const state = useDB.getState();
  const defaultAccountId = state.profile?.settings.default_account_id ?? null;
  const parsed = parseQuickText(rawText, {
    today: todayISO(state.profile?.timezone),
    defaultAccountId,
    accounts: liveRows('accounts'),
    categories: liveRows('categories'),
    modes: liveRows('payment_modes'),
    payees: liveRows('payees'),
  });
  if (!parsed) return { status: 'unreadable' };
  const memory = matchPayeeMemory(liveRows('payees'), parsed.payee);
  const target = applyRules(liveRows('rules'), {
    kind: parsed.kind,
    amount: parsed.amount,
    account_id: parsed.accountId,
    category_id: parsed.categoryId,
    mode_id: parsed.modeId,
    payee: memory?.name ?? parsed.payee,
    note: parsed.note,
    tags: parsed.tags,
    source: 'shortcut' as const,
    needs_review: true,
    exclude_from_budget: false,
    manual_category: false,
  });
  const result = target.target;
  // "20 chai" twice in a day is two purchases. Only the same text inside the retry window is a
  // repeat; the key carries a nonce so the server's unique index never merges real purchases.
  const textHash = sha256Hex(rawText.trim());
  const nowMs = Date.now();
  const outcome = recordLocalCapture({
    kind: result.kind ?? parsed.kind,
    amount: result.amount,
    date: parsed.date,
    accountId: result.account_id ?? null,
    toAccountId: parsed.toAccountId,
    categoryId: result.category_id ?? null,
    modeId: result.mode_id ?? null,
    payee: result.payee ?? 'Entry',
    payeeId: memory?.id ?? null,
    note: result.note ?? '',
    tags: result.tags ?? [],
    source: 'shortcut',
    dedupeKey: `txt:${textHash.slice(0, 16)}:${nowMs.toString(36)}${randomHex(3)}`,
    meta: { via: 'shortcut', text_hash: textHash },
    needsReview: result.needs_review,
    findRepeat: (existing) =>
      existing.find(
        (t) => t.source === 'shortcut' && t.meta?.text_hash === textHash && nowMs - Date.parse(t.created_at ?? '') < TEXT_RETRY_WINDOW_MS,
      ) ?? null,
  });
  if (outcome.status === 'created') incrementMatchedRules(target.matchedRuleIds);
  return outcome;
}

/** Created rows only; use `captureQuickText` when the caller must tell a duplicate from unreadable text. */
export function captureQuickTextToInbox(rawText: string): Transaction | null {
  const outcome = captureQuickText(rawText);
  return outcome.status === 'created' ? outcome.txn : null;
}

function resolveAccountForSms(accounts: Account[], last4: string | null, institution: string | null, type: 'bank' | 'credit_card' | 'wallet' | null): Account | null {
  const candidates = accounts.filter((account) => !account.archived && !account.deleted_at);
  if (last4) {
    const match = candidates.find((account) => account.last4?.slice(-4) === last4.slice(-4));
    if (match) return match;
  }
  if (institution) {
    const match = candidates.find((account) => fold(account.name).includes(fold(institution)) || fold(account.institution).includes(fold(institution)));
    if (match) return match;
  }
  if (type) {
    const match = candidates.find((account) => account.type === type);
    if (match) return match;
  }
  const preferred = useDB.getState().profile?.settings.default_account_id;
  return candidates.find((account) => account.id === preferred) ?? candidates[0] ?? null;
}

function resolveSmsMode(modes: PaymentMode[], key: string | null): PaymentMode | null {
  if (!key) return null;
  const aliases: Record<string, string[]> = { upi: ['upi'], bank: ['net_banking'], netbanking: ['net_banking'], credit_card: ['credit_card'], debit_card: ['debit_card'], wallet: ['wallet'] };
  const candidates = aliases[key] ?? [key];
  return modes.find((mode) => !mode.archived && !mode.deleted_at && (candidates.includes(mode.key) || fold(mode.name) === key)) ?? null;
}

export function captureSms(rawSms: string): CaptureOutcome {
  const parsed = parseSms(rawSms);
  if (!parsed) return { status: 'unreadable' };
  const state = useDB.getState();
  const accounts = liveRows('accounts');
  const modes = liveRows('payment_modes');
  const payees = liveRows('payees');
  const mode = resolveSmsMode(modes, parsed.accountHint.mode);
  const account = resolveAccountForSms(accounts, parsed.last4, parsed.accountHint.institution, parsed.accountHint.type);
  const kind = parsed.direction === 'credit' ? 'income' : 'expense';
  const rawPayee = parsed.merchant || parsed.vpa || (kind === 'income' ? 'Bank credit' : 'Card / UPI spend');
  const memory = matchPayeeMemory(payees, rawPayee);
  const applied = applyRules(liveRows('rules'), {
    kind,
    amount: parsed.amount,
    account_id: account?.id ?? null,
    category_id: memory?.category_id ?? null,
    mode_id: mode?.id ?? memory?.mode_id ?? null,
    payee: memory?.name ?? rawPayee,
    note: parsed.vpa && parsed.vpa !== rawPayee ? `UPI ${parsed.vpa}` : '',
    tags: [],
    source: 'sms' as const,
    needs_review: true,
    exclude_from_budget: false,
    manual_category: false,
  });
  const result = applied.target;
  // A credit onto a credit card is not income: a refund nets its expense category, anything else is a
  // card payment received (a transfer into the card; the owner picks the source account).
  const cardCredit = parsed.direction === 'credit' && account?.type === 'credit_card';
  const expenseCategory = result.category_id ? liveRows('categories').some((c) => c.id === result.category_id && c.kind === 'expense') : false;
  const asCardPayment = cardCredit && !(/\b(refund|reversal|reversed)\b/i.test(rawSms) && expenseCategory);
  const hash = smsHash(rawSms);
  // The reference carries the direction: the debit and credit sides of an own-account transfer share one RRN.
  const ref = parsed.ref ? parsed.ref.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) : '';
  const key = ref ? `${parsed.accountHint.mode === 'upi' || parsed.vpa ? 'upi' : 'ref'}:${ref}:${parsed.direction === 'credit' ? 'cr' : 'dr'}` : `sms:${hash.slice(0, 32)}`;
  const outcome = recordLocalCapture({
    kind: asCardPayment ? 'transfer' : (result.kind ?? kind),
    amount: result.amount,
    date: todayISO(state.profile?.timezone),
    accountId: asCardPayment ? null : (result.account_id ?? null),
    toAccountId: asCardPayment ? (account?.id ?? null) : null,
    categoryId: asCardPayment ? null : (result.category_id ?? null),
    modeId: result.mode_id ?? null,
    payee: asCardPayment ? 'Card payment' : (result.payee ?? rawPayee),
    payeeId: asCardPayment ? null : (memory?.id ?? null),
    note: asCardPayment ? 'Card payment received — pick the account it came from' : (result.note ?? ''),
    tags: result.tags ?? [],
    source: 'sms',
    dedupeKey: key,
    meta: { via: 'sms', sms_hash: hash, ...(parsed.ref ? { upi_ref: parsed.ref } : {}), ...(parsed.last4 ? { bank_last4: parsed.last4 } : {}), ...(parsed.vpa ? { vpa: parsed.vpa } : {}) },
    needsReview: result.needs_review,
    // Same key or the same message hash: nothing else, so two real purchases of one amount both stay.
    findRepeat: (existing) => existing.find((t) => t.dedupe_key === key || String(t.meta?.sms_hash ?? '') === hash) ?? null,
  });
  if (outcome.status === 'created') incrementMatchedRules(applied.matchedRuleIds);
  return outcome;
}

export function captureSmsToInbox(rawSms: string): Transaction | null {
  const outcome = captureSms(rawSms);
  return outcome.status === 'created' ? outcome.txn : null;
}
