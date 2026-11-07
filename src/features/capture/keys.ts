// Shortcut key creation, server registration, and local capture helpers.

import { supabase } from '@/data/supabase';
import { SUPABASE_URL } from '@/config';
import { useDB, put, patch, newId } from '@/data/store';
import { sha256Hex, dedupeKey, isDuplicate, smsHash } from '@core/dedupe';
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

function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function saveShortcutHashOnServer(hash: string): Promise<void> {
  const userId = useDB.getState().userId;
  if (!userId) return;
  const { error: deleteError } = await supabase.from('access_tokens').delete().eq('user_id', userId).eq('kind', 'shortcut');
  if (deleteError) throw deleteError;
  const { error: insertError } = await supabase.from('access_tokens').insert({
    user_id: userId,
    kind: 'shortcut',
    label: 'Apple Shortcuts',
    token_hash: hash,
  });
  if (insertError) throw insertError;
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
}): Transaction | null {
  const state = useDB.getState();
  const userId = state.userId ?? state.profile?.id;
  if (!userId) return null;
  const existing = liveRows('transactions');
  if (isDuplicate({ dedupe_key: fields.dedupeKey, amount: fields.amount, date: fields.date, kind: fields.kind, account_id: fields.accountId, payee: fields.payee }, existing, state.profile?.timezone ?? 'UTC')) return null;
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
  return txn;
}

function incrementMatchedRules(ids: UUID[]): void {
  const rules = useDB.getState().rows.rules;
  for (const id of ids) {
    const rule = rules[id];
    if (rule && !rule.deleted_at) patch('rules', id, { applied_count: rule.applied_count + 1 });
  }
}

export function captureQuickTextToInbox(rawText: string): Transaction | null {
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
  if (!parsed) return null;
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
  const txn = recordLocalCapture({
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
    dedupeKey: dedupeKey({ accountId: result.account_id, amount: result.amount, direction: result.kind, date: parsed.date, payee: result.payee, note: result.note }),
    meta: { via: 'shortcut' },
    needsReview: result.needs_review,
  });
  if (txn) incrementMatchedRules(target.matchedRuleIds);
  return txn;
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

export function captureSmsToInbox(rawSms: string): Transaction | null {
  const parsed = parseSms(rawSms);
  if (!parsed) return null;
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
  const hash = smsHash(rawSms);
  const key = parsed.ref ? (parsed.accountHint.mode === 'upi' || parsed.vpa ? `upi:${parsed.ref}` : `ref:${parsed.ref}`) : `sms:${hash.slice(0, 32)}`;
  const txn = recordLocalCapture({
    kind: result.kind ?? kind,
    amount: result.amount,
    date: todayISO(state.profile?.timezone),
    accountId: result.account_id ?? null,
    categoryId: result.category_id ?? null,
    modeId: result.mode_id ?? null,
    payee: result.payee ?? rawPayee,
    payeeId: memory?.id ?? null,
    note: result.note ?? '',
    tags: result.tags ?? [],
    source: 'sms',
    dedupeKey: key,
    meta: { via: 'sms', sms_hash: hash, ...(parsed.ref ? { upi_ref: parsed.ref } : {}), ...(parsed.last4 ? { bank_last4: parsed.last4 } : {}), ...(parsed.vpa ? { vpa: parsed.vpa } : {}) },
    needsReview: result.needs_review,
  });
  if (txn) incrementMatchedRules(applied.matchedRuleIds);
  return txn;
}
