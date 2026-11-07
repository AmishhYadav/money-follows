// Shortcut key (`mfs_…`) generation, local caching, and Supabase `access_tokens` registration.
// Mirrors the pattern in `src/lib/claude.ts` with `kind: 'shortcut'` and prefix `mfs_`.

import { getSupabase, isOnlineMode } from '@/data/supabase';
import { store, newId } from '@/data/store';
import { sha256Hex, dedupeKey, smsHash } from '@core/dedupe';
import { parseQuickText } from '@core/quicktext';
import { parseSms } from '@core/sms';
import { applyRules, matchPayeeMemory } from '@core/rules';
import { fold } from '@core/text';
import { todayISO } from '@core/dates';
import type { Transaction, UUID } from '@core/types';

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
    if (!parsed?.key?.startsWith('mfs_') || !parsed.hash) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredShortcutKey(entry: StoredShortcutKey | null): void {
  try {
    if (!entry) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // ignore storage errors
  }
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function upsertShortcutHashOnServer(hash: string): Promise<void> {
  if (!isOnlineMode()) return;
  const sb = getSupabase();
  const userId = store.getState().profile?.id;
  if (!sb || !userId) return;

  await sb
    .from('access_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('kind', 'shortcut')
    .is('revoked_at', null);

  await sb.from('access_tokens').insert({
    user_id: userId,
    kind: 'shortcut',
    label: 'Apple Shortcuts',
    token_hash: hash,
  });
}

/**
 * Generates (or rotates) a fresh `mfs_…` shortcut key, persists the raw key locally,
 * and stores only its 64-char SHA-256 hex digest in `access_tokens` (`kind = 'shortcut'`).
 */
export async function generateShortcutKey(): Promise<StoredShortcutKey> {
  const raw = `mfs_${randomHex(20)}`;
  const hash = sha256Hex(raw);
  const entry: StoredShortcutKey = {
    key: raw,
    hash,
    createdAt: new Date().toISOString(),
  };
  writeStoredShortcutKey(entry);
  await upsertShortcutHashOnServer(hash);
  return entry;
}

export async function ensureShortcutKey(): Promise<StoredShortcutKey> {
  const existing = readStoredShortcutKey();
  if (existing) return existing;
  return generateShortcutKey();
}

export async function revokeShortcutKey(): Promise<void> {
  writeStoredShortcutKey(null);
  if (!isOnlineMode()) return;
  const sb = getSupabase();
  const userId = store.getState().profile?.id;
  if (!sb || !userId) return;
  await sb
    .from('access_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('kind', 'shortcut')
    .is('revoked_at', null);
}

export function apiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  if (envUrl) return envUrl.replace(/\/$/, '');
  if (typeof window !== 'undefined') return `${window.location.origin}/api`;
  return 'https://moneyfollows.app/api';
}

export function captureEndpointUrls(key?: string): {
  textUrl: string;
  smsUrl: string;
  summaryUrl: string;
} {
  const base = apiBaseUrl();
  const q = key ? `?key=${encodeURIComponent(key)}` : '';
  return {
    textUrl: `${base}/capture/text${q}`,
    smsUrl: `${base}/capture/sms${q}`,
    summaryUrl: `${base}/capture/summary${key ? `${q}&format=text` : '?format=text'}`,
  };
}

/**
 * Captures a shorthand text string directly into the local ledger inbox (applying payee memory & rules).
 * Used by the interactive tester in ShortcutsScreen and by ClipboardAssist.
 */
export function captureQuickTextToInbox(rawText: string): Transaction | null {
  const s = store.getState();
  const parsed = parseQuickText(rawText, {
    today: todayISO(),
    accounts: s.accounts,
    categories: s.categories,
    modes: s.payment_modes,
    payees: s.payees,
  });
  if (!parsed) return null;

  const target = {
    kind: parsed.kind,
    amount: parsed.amount,
    account_id: parsed.accountId,
    category_id: parsed.categoryId,
    mode_id: parsed.modeId,
    payee: parsed.payee,
    note: parsed.note,
    tags: parsed.tags,
    source: 'shortcut' as const,
    needs_review: true,
    exclude_from_budget: false,
    manual_category: false,
  };

  const applied = applyRules(s.rules, target);
  const finalTarget = applied.target;
  const now = new Date().toISOString();
  const id = newId();
  const key = dedupeKey({
    accountId: finalTarget.account_id,
    amount: finalTarget.amount,
    direction: finalTarget.kind,
    date: parsed.date,
    payee: finalTarget.payee,
    note: finalTarget.note,
  });

  const txn: Transaction = {
    id,
    user_id: s.profile?.id ?? ('00000000-0000-0000-0000-000000000000' as UUID),
    kind: finalTarget.kind,
    amount: finalTarget.amount,
    currency: s.profile?.currency ?? 'INR',
    fx_rate: 1,
    native_amount: finalTarget.amount,
    account_id: finalTarget.account_id ?? null,
    to_account_id: parsed.toAccountId,
    category_id: finalTarget.category_id ?? null,
    mode_id: finalTarget.mode_id ?? null,
    date: parsed.date,
    time: null,
    payee: finalTarget.payee || 'Entry',
    note: finalTarget.note || '',
    tags: finalTarget.tags ?? [],
    attachment_path: null,
    recurring_id: null,
    parent_id: null,
    source: 'shortcut',
    needs_review: finalTarget.needs_review ?? true,
    exclude_from_budget: finalTarget.exclude_from_budget ?? false,
    dedupe_key: key,
    meta: { via: 'shortcut' },
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };

  store.upsert('transactions', txn, {
    label: `Captured ${txn.payee}`,
    undo: () => store.softDelete('transactions', txn.id),
  });

  for (const rId of applied.matchedRuleIds) {
    const rule = s.rules.find((r) => r.id === rId);
    if (rule) {
      store.upsert('rules', {
        ...rule,
        applied_count: (rule.applied_count ?? 0) + 1,
        updated_at: now,
      });
    }
  }

  return txn;
}

/**
 * Captures a bank/UPI SMS string directly into the local ledger inbox (applying payee memory & rules).
 * Used by the interactive tester in SmsSetup and by ClipboardAssist.
 */
export function captureSmsToInbox(rawSms: string): Transaction | null {
  const parsed = parseSms(rawSms);
  if (!parsed) return null;

  const s = store.getState();
  const activeAccounts = s.accounts.filter((a) => !a.archived && !a.deleted_at);
  let matchedAcct =
    (parsed.last4
      ? activeAccounts.find((a) => a.last4 && a.last4.slice(-4) === parsed.last4?.slice(-4))
      : undefined) ??
    (parsed.accountHint.institution
      ? activeAccounts.find((a) => {
          const instFold = fold(parsed.accountHint.institution ?? '');
          return (
            fold(a.name).includes(instFold) || fold(a.institution ?? '').includes(instFold)
          );
        })
      : undefined) ??
    activeAccounts.find((a) => a.is_default) ??
    activeAccounts[0] ??
    null;

  const activeModes = s.payment_modes.filter((m) => !m.archived && !m.deleted_at);
  const matchedMode = parsed.accountHint.mode
    ? activeModes.find(
        (m) => m.slug === parsed.accountHint.mode || fold(m.name) === parsed.accountHint.mode,
      ) ?? null
    : null;

  const kind = parsed.direction === 'credit' ? 'income' : 'expense';
  const rawMerchant =
    parsed.merchant || parsed.vpa || (kind === 'income' ? 'Bank credit' : 'Card / UPI spend');
  const memPayee = matchPayeeMemory(s.payees, rawMerchant);

  const target = {
    kind: kind as 'expense' | 'income',
    amount: parsed.amount,
    account_id: matchedAcct?.id ?? null,
    category_id: memPayee?.default_category_id ?? null,
    mode_id: matchedMode?.id ?? memPayee?.default_mode_id ?? null,
    payee: memPayee?.name ?? rawMerchant,
    note: parsed.vpa && parsed.vpa !== (memPayee?.name ?? rawMerchant) ? `UPI ${parsed.vpa}` : '',
    tags: [] as string[],
    source: 'sms' as const,
    needs_review: true,
    exclude_from_budget: false,
    manual_category: false,
  };

  const applied = applyRules(s.rules, target);
  const finalTarget = applied.target;
  const hash = smsHash(rawSms);
  const key = parsed.ref
    ? parsed.accountHint.mode === 'upi' || parsed.vpa
      ? `upi:${parsed.ref}`
      : `ref:${parsed.ref}`
    : `sms:${hash.slice(0, 32)}`;

  const now = new Date().toISOString();
  const txn: Transaction = {
    id: newId(),
    user_id: s.profile?.id ?? ('00000000-0000-0000-0000-000000000000' as UUID),
    kind: finalTarget.kind,
    amount: finalTarget.amount,
    currency: s.profile?.currency ?? 'INR',
    fx_rate: 1,
    native_amount: finalTarget.amount,
    account_id: finalTarget.account_id ?? null,
    to_account_id: null,
    category_id: finalTarget.category_id ?? null,
    mode_id: finalTarget.mode_id ?? null,
    date: todayISO(),
    time: null,
    payee: finalTarget.payee || 'Entry',
    note: finalTarget.note || '',
    tags: finalTarget.tags ?? [],
    attachment_path: null,
    recurring_id: null,
    parent_id: null,
    source: 'sms',
    needs_review: finalTarget.needs_review ?? true,
    exclude_from_budget: finalTarget.exclude_from_budget ?? false,
    dedupe_key: key,
    meta: {
      via: 'sms',
      sms_hash: hash,
      ...(parsed.ref ? { upi_ref: parsed.ref } : {}),
      ...(parsed.last4 ? { bank_last4: parsed.last4 } : {}),
      ...(parsed.vpa ? { vpa: parsed.vpa } : {}),
    },
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };

  store.upsert('transactions', txn, {
    label: `Captured SMS · ${txn.payee}`,
    undo: () => store.softDelete('transactions', txn.id),
  });

  for (const rId of applied.matchedRuleIds) {
    const rule = s.rules.find((r) => r.id === rId);
    if (rule) {
      store.upsert('rules', {
        ...rule,
        applied_count: (rule.applied_count ?? 0) + 1,
        updated_at: now,
      });
    }
  }

  return txn;
}
