// Server handler for `/capture/text`, `/capture/sms`, and `/capture/summary`.
// Authenticates via `mfs_…` shortcut tokens (never `mfc_…` connector tokens),
// applies payee memory and active categorisation rules and enforces idempotency on `dedupe_key`.
// It sends no push itself: the minutely tick (`capturesKind`) sends exactly one notice per capture,
// honouring `profile.settings.notify.captures` and quiet hours.

import { adminClient, preflight, json } from '../_shared/server.ts';
import { parseSms } from '../_shared/core/sms.ts';
import { parseQuickText } from '../_shared/core/quicktext.ts';
import { applyRules, matchPayeeMemory } from '../_shared/core/rules.ts';
import { sha256Hex, smsHash } from '../_shared/core/dedupe.ts';
import { convert, formatMoney, lookupFallbackRate, roundRate } from '../_shared/core/money.ts';
import { addDays, daysLeftIn, isISODate, localDateOf, periodOf, zonedNow, zonedToUtc } from '../_shared/core/dates.ts';
import { fold } from '../_shared/core/text.ts';
import { incomeOf, linesByTxn, spendParts } from '../_shared/core/ledger.ts';
import { budgetFor, safeToSpend } from '../_shared/core/budget.ts';
import type {
  Account,
  Budget,
  Category,
  Currency,
  ISODate,
  Payee,
  PaymentMode,
  Profile,
  Rule,
  Transaction,
  UUID,
} from '../_shared/core/types.ts';

// Minimal structural interface matching `@supabase/supabase-js` and fake test doubles.
export interface CaptureAdmin {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
}

export interface CaptureOptions {
  now?: Date;
}

/** Largest amount a capture may carry, in minor units (1e12 paise = 10 billion rupees). */
export const MAX_CAPTURE_MINOR = 1e12;
/** Request bodies above this are refused before parsing. */
export const MAX_CAPTURE_BODY_BYTES = 16 * 1024;
/** Same quick text again within this window counts as a network retry, not a second purchase. */
export const TEXT_RETRY_WINDOW_MS = 2 * 60 * 1000;

// Database CHECKs: transactions.payee <= 80, transactions.note <= 500 characters.
const MAX_PAYEE = 80;
const MAX_NOTE = 500;

/** Trim to `max` characters without splitting a surrogate pair. */
export function clip(value: string | null | undefined, max: number): string {
  const chars = Array.from((value ?? '').trim());
  return chars.length <= max ? chars.join('') : chars.slice(0, max).join('');
}

/** Shortcut keys travel in headers only: URLs and bodies end up in logs and history. */
function extractShortcutToken(req: Request): string | null {
  const auth = req.headers.get('authorization') ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const tok = auth.slice(7).trim();
    if (tok) return tok;
  }
  const headerKey = req.headers.get('x-shortcut-key');
  if (headerKey?.trim()) return headerKey.trim();
  return null;
}

function err(message: string, status = 400, code = 'request_error'): Response {
  return json({ error: message, code }, { status });
}

async function authenticateShortcut(
  admin: CaptureAdmin,
  rawToken: string | null,
): Promise<{ userId: UUID; tokenId: UUID } | Response> {
  if (!rawToken || !rawToken.startsWith('mfs_') || rawToken.length < 16) {
    return err('Unauthorized: valid shortcut key (mfs_…) required', 401, 'unauthorized');
  }
  const hash = sha256Hex(rawToken);
  const { data, error } = await admin
    .from('access_tokens')
    .select('id, user_id, kind')
    .eq('token_hash', hash)
    .eq('kind', 'shortcut')
    .maybeSingle();

  if (error || !data?.user_id) {
    return err('Unauthorized: invalid or revoked shortcut key', 401, 'unauthorized');
  }

  await admin
    .from('access_tokens')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', data.id)
    .eq('user_id', data.user_id);

  return { userId: data.user_id as UUID, tokenId: data.id as UUID };
}

interface UserCaptureContext {
  profile: Profile | null;
  accounts: Account[];
  categories: Category[];
  modes: PaymentMode[];
  payees: Payee[];
  rules: Rule[];
}

async function loadUserContext(admin: CaptureAdmin, userId: UUID): Promise<UserCaptureContext> {
  const [profRes, acctRes, catRes, modeRes, payeeRes, ruleRes] = await Promise.all([
    admin.from('profiles').select('*').eq('id', userId).maybeSingle(),
    admin.from('accounts').select('*').eq('user_id', userId).is('deleted_at', null),
    admin.from('categories').select('*').eq('user_id', userId).is('deleted_at', null),
    admin.from('payment_modes').select('*').eq('user_id', userId).is('deleted_at', null),
    admin.from('payees').select('*').eq('user_id', userId).is('deleted_at', null),
    admin.from('rules').select('*').eq('user_id', userId).is('deleted_at', null),
  ]);

  return {
    profile: (profRes.data as Profile | null) ?? null,
    accounts: (acctRes.data as Account[] | null) ?? [],
    categories: (catRes.data as Category[] | null) ?? [],
    modes: (modeRes.data as PaymentMode[] | null) ?? [],
    payees: (payeeRes.data as Payee[] | null) ?? [],
    rules: (ruleRes.data as Rule[] | null) ?? [],
  };
}

function resolveAccountForSms(
  accounts: Account[],
  last4: string | null,
  institution: string | null,
  typeHint: 'bank' | 'credit_card' | 'wallet' | null,
  defaultAccountId?: string | null,
): Account | null {
  const active = accounts.filter((a) => !a.archived && !a.deleted_at);
  if (active.length === 0) return null;

  if (last4) {
    const byLast4 = active.find((a) => a.last4 && a.last4.slice(-4) === last4.slice(-4));
    if (byLast4) return byLast4;
  }

  if (institution) {
    const instFold = fold(institution);
    const candidates = active.filter((a) => {
      const nf = fold(a.name);
      const inf = fold(a.institution ?? '');
      return nf.includes(instFold) || inf.includes(instFold);
    });
    if (candidates.length > 0) {
      if (typeHint) {
        const typed = candidates.find((a) => a.type === typeHint);
        if (typed) return typed;
      }
      return candidates[0];
    }
  }

  if (typeHint) {
    const byKind = active.find((a) => a.type === typeHint);
    if (byKind) return byKind;
  }

  return active.find((a) => a.id === defaultAccountId) ?? active[0];
}

function resolveModeBySlug(modes: PaymentMode[], slug: string | null): PaymentMode | null {
  if (!slug) return null;
  const active = modes.filter((m) => !m.archived && !m.deleted_at);
  const aliases: Record<string, string[]> = {
    card: ['debit_card', 'credit_card'],
    bank: ['net_banking'],
    netbanking: ['net_banking'],
  };
  const keys = aliases[slug] ?? [slug];
  return (
    active.find((m) => keys.includes(m.key) || fold(m.name) === slug) ?? null
  );
}

async function insertIdempotentTransaction(
  admin: CaptureAdmin,
  row: Record<string, unknown>,
  matchedRuleIds: UUID[],
  rules: Rule[],
): Promise<{ transaction: Transaction; duplicate: boolean } | { error: string }> {
  const userId = row.user_id as UUID;
  const dedupe = row.dedupe_key as string | null;

  if (dedupe) {
    const { data: existing } = await admin
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .eq('dedupe_key', dedupe)
      .is('deleted_at', null)
      .maybeSingle();

    if (existing) {
      return { transaction: existing as Transaction, duplicate: true };
    }
  }

  const { data: inserted, error } = await admin
    .from('transactions')
    .insert(row)
    .select('*')
    .single();

  if (error) {
    // Handle race condition on unique index `(user_id, dedupe_key)` (Postgres 23505)
    if (dedupe && (error.code === '23505' || String(error.message ?? '').includes('duplicate'))) {
      const { data: existingRace } = await admin
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .eq('dedupe_key', dedupe)
        .is('deleted_at', null)
        .maybeSingle();
      if (existingRace) {
        return { transaction: existingRace as Transaction, duplicate: true };
      }
    }
    // Never hand a raw database message to the caller; log it for us instead.
    console.error('[capture] transaction insert failed:', error.code ?? '', error.message ?? '');
    return { error: 'Could not save this right now. Try again in a moment.' };
  }

  // Increment applied_count on matched rules
  for (const rId of matchedRuleIds) {
    const rObj = rules.find((r) => r.id === rId);
    if (rObj) {
      await admin
        .from('rules')
        .update({ applied_count: (rObj.applied_count ?? 0) + 1, updated_at: new Date().toISOString() })
        .eq('id', rId)
        .eq('user_id', userId);
    }
  }

  return { transaction: inserted as Transaction, duplicate: false };
}

function wantsPlainText(req: Request, url: URL): boolean {
  const fmt = url.searchParams.get('format')?.toLowerCase();
  if (fmt === 'text' || fmt === 'plain') return true;
  const accept = (req.headers.get('accept') ?? '').toLowerCase();
  return accept.startsWith('text/plain');
}

function plainTextResponse(sentence: string, status = 200): Response {
  return new Response(sentence, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'access-control-allow-origin': '*',
    },
  });
}

/** Read the body up to `limit` bytes. Returns null when it is bigger. */
async function readBodyCapped(req: Request, limit: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function parsePayload(req: Request, raw: string): Record<string, unknown> {
  const ct = (req.headers.get('content-type') ?? '').toLowerCase();
  if (!raw.trim()) return {};
  if (ct.includes('application/json') || raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // fall through to plain text
    }
  }
  return { text: raw.trim() };
}

type FxRow = { rate: number | string };

/**
 * Latest stored reference rate for `base -> quote` on or before `day`: the direct row, else the
 * inverse of `quote -> base`.
 */
async function storedRate(admin: CaptureAdmin, base: string, quote: string, day: string): Promise<number | null> {
  const pick = async (b: string, q: string): Promise<number | null> => {
    const { data } = await admin
      .from('fx_rates')
      .select('rate')
      .eq('base', b)
      .eq('quote', q)
      .lte('day', day)
      .order('day', { ascending: false })
      .limit(1);
    const row = (Array.isArray(data) ? data[0] : data) as FxRow | undefined;
    const n = row ? Number(row.rate) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const direct = await pick(base, quote);
  if (direct !== null) return direct;
  const inverse = await pick(quote, base);
  return inverse !== null ? 1 / inverse : null;
}

/**
 * Rate to multiply `from` by to get `to`: stored `fx_rates` first (direct, inverse, then via INR),
 * then the built-in table. `null` means no rate is known; the caller keeps 1 and flags the row.
 */
export async function lookupCaptureRate(
  admin: CaptureAdmin,
  from: string,
  to: string,
  day: string,
): Promise<number | null> {
  const src = from.toUpperCase();
  const dst = to.toUpperCase();
  if (src === dst) return 1;
  const direct = await storedRate(admin, src, dst, day);
  if (direct !== null) return roundRate(direct);
  if (src !== 'INR' && dst !== 'INR') {
    const [a, b] = await Promise.all([storedRate(admin, src, 'INR', day), storedRate(admin, 'INR', dst, day)]);
    if (a !== null && b !== null) return roundRate(a * b);
  }
  return lookupFallbackRate(src, dst);
}

function textReply(
  req: Request,
  url: URL,
  txn: Transaction,
  duplicate: boolean,
  matchedRules: UUID[],
  ctx: UserCaptureContext,
): Response {
  const cat = txn.category_id ? ctx.categories.find((c) => c.id === txn.category_id) : null;
  const amt = formatMoney(txn.amount, { currency: txn.currency || 'INR' });
  const what = `${amt} for ${txn.payee || 'entry'}${cat ? ` under ${cat.name}` : ''}`;
  // A duplicate must say so: "Logged" would claim a second entry that was never made.
  const sentence = duplicate ? `Already logged ${what}.` : `Logged ${what}.`;
  if (wantsPlainText(req, url)) return plainTextResponse(sentence);
  return json({ ok: true, duplicate, transaction: txn, matched_rules: matchedRules, sentence });
}

export async function serveCapture(
  req: Request,
  admin: CaptureAdmin,
  opts: CaptureOptions = {},
): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;

  const url = new URL(req.url);
  const segments = url.pathname.split('/').filter(Boolean);
  const apiIndex = segments.lastIndexOf('api');
  const path = `/${segments.slice(apiIndex >= 0 ? apiIndex + 1 : 0).join('/')}`;
  const now = opts.now ?? new Date();

  // Authenticate first: an unauthenticated caller never gets its body read or parsed.
  const auth = await authenticateShortcut(admin, extractShortcutToken(req));
  if (auth instanceof Response) return auth;
  const { userId } = auth;

  let payload: Record<string, unknown> = {};
  if (req.method === 'POST') {
    const raw = await readBodyCapped(req, MAX_CAPTURE_BODY_BYTES).catch(() => '');
    if (raw === null) {
      return err('That request is too large (limit 16 KB).', 413, 'payload_too_large');
    }
    payload = parsePayload(req, raw);
  }

  // ── GET /capture/summary ──────────────────────────────────────────────────
  if (req.method === 'GET' && path === '/capture/summary') {
    const profileRes = await admin.from('profiles').select('*').eq('id', userId).maybeSingle();
    const profile = (profileRes.data as Profile | null) ?? null;
    const timezone = profile?.timezone ?? 'UTC';
    const today = zonedNow(timezone, now).date;
    const period = periodOf(today, profile?.month_start_day ?? 1);
    const month = period.month;
    const startAt = zonedToUtc(period.start, '00:00', timezone).toISOString();
    const endAt = zonedToUtc(addDays(period.end, 1), '00:00', timezone).toISOString();

    const [txRes, budRes, overrideRes, catRes, lineRes] = await Promise.all([
      admin
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .is('deleted_at', null)
        .gte('occurred_at', startAt)
        .lt('occurred_at', endAt),
      admin
        .from('budgets')
        .select('*')
        .eq('user_id', userId)
        .is('category_id', null)
        .is('deleted_at', null),
      admin.from('budget_overrides').select('*').eq('user_id', userId).is('deleted_at', null),
      admin.from('categories').select('id, kind').eq('user_id', userId).is('deleted_at', null),
      admin.from('transaction_lines').select('*').eq('user_id', userId).is('deleted_at', null),
    ]);

    const currency = profile?.base_currency ?? 'INR';
    const txns = (txRes.data as Transaction[] | null) ?? [];
    const budgets = (budRes.data as Budget[] | null) ?? [];
    const overrides = (overrideRes.data as import('../_shared/core/types.ts').BudgetOverride[] | null) ?? [];
    const categories = (catRes.data as Category[] | null) ?? [];
    const lines = linesByTxn((lineRes.data as import('../_shared/core/types.ts').TransactionLine[] | null) ?? []);
    const expenseCategories = new Set(categories.filter((category) => category.kind === 'expense').map((category) => category.id));
    const isExpenseCategory = (id: string | null) => !!id && expenseCategories.has(id);
    let spent = 0;
    let income = 0;
    let todaySpent = 0;
    for (const txn of txns) {
      if (txn.exclude_from_budget || txn.kind === 'transfer' || txn.kind === 'adjustment') continue;
      const date = localDateOf(txn.occurred_at, timezone);
      const parts = spendParts(txn, lines.get(txn.id), isExpenseCategory);
      const amountSpent = parts.reduce((sum, part) => sum + part.amount, 0);
      spent += amountSpent;
      if (date === today) todaySpent += amountSpent;
      income += incomeOf(txn, isExpenseCategory);
    }
    const daysLeft = daysLeftIn(period, today);
    const overallBudget = budgetFor(budgets, overrides, null, period);
    const safePerDay = overallBudget
      ? safeToSpend({ limit: overallBudget.limit, spent, reserved: 0, plannedGoals: 0, daysLeft })
      : Math.max(0, Math.floor((income - spent) / Math.max(1, daysLeft)));
    const inboxCount = txns.filter((t) => t.needs_review).length;

    const todayFmt = formatMoney(todaySpent, { currency });
    const monthFmt = formatMoney(spent, { currency });
    const safeFmt = formatMoney(safePerDay, { currency });
    const sentence =
      overallBudget
        ? `Today you spent ${todayFmt}. This month is ${monthFmt}, with ${safeFmt} safe to spend per day.`
        : `Today you spent ${todayFmt}. Total spent this month is ${monthFmt}.`;

    if (wantsPlainText(req, url)) {
      return plainTextResponse(sentence);
    }

    return json({
      ok: true,
      today,
      month,
      currency,
      today_spent: todaySpent,
      month_spent: spent,
      month_income: income,
      month_net: income - spent,
      safe_to_spend_per_day: safePerDay,
      days_left: daysLeft,
      inbox_count: inboxCount,
      sentence,
    });
  }

  // ── POST /capture/text ────────────────────────────────────────────────────
  if (req.method === 'POST' && path === '/capture/text') {
    // Text travels in the body only: query strings end up in logs and browser history.
    const rawText = String(payload.text ?? payload.q ?? '').trim();
    if (!rawText) {
      return err('Missing `text` to parse', 400, 'invalid_input');
    }

    const ctx = await loadUserContext(admin, userId);
    const parsed = parseQuickText(rawText, {
      today: zonedNow(ctx.profile?.timezone ?? 'UTC', now).date,
      accounts: ctx.accounts,
      categories: ctx.categories,
      modes: ctx.modes,
      payees: ctx.payees,
    });

    if (!parsed) {
      return err('Could not find a valid amount in text', 422, 'unparseable_text');
    }
    if (parsed.amount >= MAX_CAPTURE_MINOR) {
      return err('That amount is too large to log from text. Add it in the app instead.', 422, 'amount_too_large');
    }

    const explicitDate =
      typeof payload.date === 'string' && isISODate(payload.date) ? (payload.date as ISODate) : parsed.date;
    const explicitAccountId =
      typeof payload.account_id === 'string' ? (payload.account_id as UUID) : parsed.accountId;
    const explicitCategoryId =
      typeof payload.category_id === 'string' ? (payload.category_id as UUID) : null;
    const explicitModeId =
      typeof payload.mode_id === 'string' ? (payload.mode_id as UUID) : parsed.modeId;

    const ruleTarget = {
      kind: parsed.kind,
      amount: parsed.amount,
      account_id: explicitAccountId,
      category_id: explicitCategoryId ?? parsed.categoryId,
      mode_id: explicitModeId,
      payee: parsed.payee,
      note: typeof payload.note === 'string' ? payload.note : parsed.note,
      tags: parsed.tags,
      source: 'shortcut' as const,
      needs_review: true,
      exclude_from_budget: false,
      manual_category: Boolean(explicitCategoryId),
    };

    const applied = applyRules(ctx.rules, ruleTarget);
    const finalTarget = applied.target;

    // Two real purchases can have identical text ("20 chai" twice in a day), so content alone
    // never dedupes. A client-supplied `dedupe_key` is honoured; without one, the same text
    // inside the retry window counts as a retried request.
    const clientKey =
      typeof payload.dedupe_key === 'string' && payload.dedupe_key.trim()
        ? payload.dedupe_key.trim().slice(0, 200)
        : null;
    const textHash = sha256Hex(
      JSON.stringify([rawText, payload.date ?? null, payload.account_id ?? null, payload.category_id ?? null, payload.mode_id ?? null, payload.note ?? null]),
    );
    const key = clientKey ?? `txt:${textHash.slice(0, 16)}:${now.getTime().toString(36)}${crypto.randomUUID().slice(0, 6)}`;

    if (!clientKey) {
      const since = new Date(now.getTime() - TEXT_RETRY_WINDOW_MS).toISOString();
      const { data: recent } = await admin
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .eq('source', 'shortcut')
        .is('deleted_at', null)
        .gte('created_at', since);
      const retry = ((recent as Transaction[] | null) ?? []).find(
        (t) => (t.meta as Record<string, unknown> | null)?.text_hash === textHash,
      );
      if (retry) {
        return textReply(req, url, retry, true, applied.matchedRuleIds, ctx);
      }
    }

    const targetAccount = ctx.accounts.find((a) => a.id === finalTarget.account_id);
    const baseCurrency = (ctx.profile?.base_currency ?? 'INR') as Currency;
    const currency = (targetAccount?.currency ?? baseCurrency) as Currency;
    const isBase = currency.toUpperCase() === baseCurrency.toUpperCase();
    const looked = isBase ? 1 : await lookupCaptureRate(admin, currency, baseCurrency, explicitDate);
    const fx_rate = looked ?? 1;
    const fxMissing = !isBase && looked === null;
    const amount_base = isBase ? finalTarget.amount : convert(finalTarget.amount, fx_rate, currency, baseCurrency);
    const nowIso = now.toISOString();

    const toAccount = parsed.toAccountId ? ctx.accounts.find((a) => a.id === parsed.toAccountId) : undefined;
    let to_amount: number | null = null;
    let toFxMissing = false;
    if (parsed.toAccountId && targetAccount && toAccount && targetAccount.currency !== toAccount.currency) {
      const toRate = await lookupCaptureRate(admin, currency, toAccount.currency, explicitDate);
      toFxMissing = toRate === null;
      to_amount = convert(finalTarget.amount, toRate ?? 1, currency, toAccount.currency);
    }

    const row: Record<string, unknown> = {
      user_id: userId,
      kind: finalTarget.kind,
      amount: finalTarget.amount,
      currency,
      fx_rate,
      amount_base,
      account_id: finalTarget.account_id,
      to_account_id: parsed.toAccountId,
      to_amount,
      category_id: finalTarget.category_id,
      payee_id: matchPayeeMemory(ctx.payees, finalTarget.payee ?? '')?.id ?? null,
      mode_id: finalTarget.mode_id,
      occurred_at: zonedToUtc(explicitDate, '12:00', ctx.profile?.timezone ?? 'UTC').toISOString(),
      payee: clip(finalTarget.payee, MAX_PAYEE) || 'Entry',
      note: clip(finalTarget.note, MAX_NOTE),
      tags: finalTarget.tags ?? [],
      source: 'shortcut',
      status: 'cleared',
      needs_review: finalTarget.needs_review ?? true,
      exclude_from_budget: finalTarget.exclude_from_budget ?? false,
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      dedupe_key: key,
      meta: {
        via: 'shortcut',
        text_hash: textHash,
        ...(fxMissing || toFxMissing ? { fx_missing: true } : {}),
      },
      created_at: nowIso,
      updated_at: nowIso,
    };

    const saved = await insertIdempotentTransaction(admin, row, applied.matchedRuleIds, ctx.rules);
    if ('error' in saved) {
      return err(saved.error, 500, 'db_error');
    }
    return textReply(req, url, saved.transaction, saved.duplicate, applied.matchedRuleIds, ctx);
  }

  // ── POST /capture/sms ─────────────────────────────────────────────────────
  if (req.method === 'POST' && path === '/capture/sms') {
    // SMS text travels in the body only: query strings end up in logs and browser history.
    const rawSms = String(payload.sms ?? payload.text ?? payload.body ?? '').trim();
    if (!rawSms) {
      return err('Missing `sms` or `text` field', 400, 'invalid_input');
    }

    const parsed = parseSms(rawSms);
    if (!parsed) {
      // Return 200 with `{ ok: false, skipped: true }` or 422? Returning 200 `{ ok: true, skipped: true }`
      // prevents Apple Shortcuts from showing an error dialog on OTP or promotional SMS.
      const msg = 'Skipped non-transaction SMS (OTP, promotional, or reminder).';
      if (wantsPlainText(req, url)) {
        return plainTextResponse(msg);
      }
      return json({
        ok: true,
        skipped: true,
        reason: 'not_a_transaction_sms',
        sentence: msg,
      });
    }

    if (parsed.amount >= MAX_CAPTURE_MINOR) {
      const msg = 'Skipped an SMS with an amount too large to trust. Add it in the app if it is real.';
      if (wantsPlainText(req, url)) return plainTextResponse(msg);
      return json({ ok: true, skipped: true, reason: 'amount_too_large', sentence: msg });
    }

    const ctx = await loadUserContext(admin, userId);
    const captureToday = zonedNow(ctx.profile?.timezone ?? 'UTC', now).date;
    const kind = parsed.direction === 'credit' ? 'income' : 'expense';
    const matchedAcct = resolveAccountForSms(
      ctx.accounts,
      parsed.last4,
      parsed.accountHint.institution,
      parsed.accountHint.type,
      ctx.profile?.settings?.default_account_id,
    );
    const matchedMode = resolveModeBySlug(ctx.modes, parsed.accountHint.mode);
    const rawMerchant = parsed.merchant || parsed.vpa || (kind === 'income' ? 'Bank credit' : 'Card / UPI spend');
    const memPayee = matchPayeeMemory(ctx.payees, rawMerchant);

    const initialPayee = memPayee?.name ?? rawMerchant;
    const initialCategoryId = memPayee?.category_id ?? null;
    const initialModeId = matchedMode?.id ?? memPayee?.mode_id ?? null;

    const ruleTarget = {
      kind: kind as 'expense' | 'income',
      amount: parsed.amount,
      account_id: matchedAcct?.id ?? null,
      category_id: initialCategoryId,
      mode_id: initialModeId,
      payee: initialPayee,
      note: parsed.vpa && parsed.vpa !== initialPayee ? `UPI ${parsed.vpa}` : '',
      tags: [] as string[],
      source: 'sms' as const,
      needs_review: true,
      exclude_from_budget: false,
      manual_category: false,
    };

    const applied = applyRules(ctx.rules, ruleTarget);
    const finalTarget = applied.target;

    const hash = smsHash(rawSms);
    // The debit and credit sides of an own-account transfer share one bank reference, so the key
    // carries the direction and both sides are kept.
    const ref = parsed.ref ? parsed.ref.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) : '';
    const dir = parsed.direction === 'credit' ? 'cr' : 'dr';
    const key = ref
      ? `${parsed.accountHint.mode === 'upi' || parsed.vpa ? 'upi' : 'ref'}:${ref}:${dir}`
      : `sms:${hash.slice(0, 32)}`;

    const explicitDate =
      typeof payload.date === 'string' && isISODate(payload.date) ? (payload.date as ISODate) : captureToday;

    // A credit that lands on a credit card is not income. A refund (card credit with a known
    // expense category) nets that category, per the ledger's refund model. Anything else is a
    // card payment received: a transfer into the card whose source account the owner picks.
    const isExpenseCategory = (id: string | null | undefined) =>
      !!id && ctx.categories.some((c) => c.id === id && c.kind === 'expense');
    const cardCredit = parsed.direction === 'credit' && matchedAcct?.type === 'credit_card';
    const asRefund =
      cardCredit && /\b(refund|reversal|reversed)\b/i.test(rawSms) && isExpenseCategory(finalTarget.category_id);
    const asCardPayment = cardCredit && !asRefund;

    const targetAccount = ctx.accounts.find((a) => a.id === finalTarget.account_id);
    const baseCurrency = (ctx.profile?.base_currency ?? 'INR') as Currency;
    const currency = (targetAccount?.currency ?? baseCurrency) as Currency;
    const isBase = currency.toUpperCase() === baseCurrency.toUpperCase();
    const looked = isBase ? 1 : await lookupCaptureRate(admin, currency, baseCurrency, explicitDate);
    const fx_rate = looked ?? 1;
    const fxMissing = !isBase && looked === null;
    const amount_base = isBase ? finalTarget.amount : convert(finalTarget.amount, fx_rate, currency, baseCurrency);
    const nowIso = now.toISOString();

    const meta: Record<string, unknown> = {
      via: 'sms',
      sms_hash: hash,
    };
    if (parsed.ref) meta.upi_ref = parsed.ref;
    if (parsed.last4) meta.bank_last4 = parsed.last4;
    if (parsed.vpa) meta.vpa = parsed.vpa;
    if (fxMissing) meta.fx_missing = true;
    if (asCardPayment) meta.card_payment_received = true;
    if (asRefund) meta.card_refund = true;

    const row: Record<string, unknown> = {
      user_id: userId,
      kind: asCardPayment ? 'transfer' : finalTarget.kind,
      amount: finalTarget.amount,
      currency,
      fx_rate,
      amount_base,
      // Card payment: the source is unknown, so only the receiving card is set.
      account_id: asCardPayment ? null : finalTarget.account_id,
      to_account_id: asCardPayment ? (matchedAcct?.id ?? null) : null,
      to_amount: null,
      category_id: asCardPayment ? null : finalTarget.category_id,
      payee_id: asCardPayment ? null : (matchPayeeMemory(ctx.payees, finalTarget.payee ?? '')?.id ?? null),
      mode_id: finalTarget.mode_id,
      occurred_at: zonedToUtc(explicitDate, '12:00', ctx.profile?.timezone ?? 'UTC').toISOString(),
      payee: asCardPayment ? 'Card payment' : clip(finalTarget.payee, MAX_PAYEE) || 'Entry',
      note: asCardPayment
        ? 'Card payment received — pick the account it came from'
        : clip(finalTarget.note, MAX_NOTE),
      tags: finalTarget.tags ?? [],
      source: 'sms',
      status: 'cleared',
      needs_review: true,
      exclude_from_budget: finalTarget.exclude_from_budget ?? false,
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      dedupe_key: key,
      meta,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const saved = await insertIdempotentTransaction(admin, row, applied.matchedRuleIds, ctx.rules);
    if ('error' in saved) {
      return err(saved.error, 500, 'db_error');
    }

    const catObj = saved.transaction.category_id
      ? ctx.categories.find((c) => c.id === saved.transaction.category_id)
      : null;
    const amtFormatted = formatMoney(saved.transaction.amount, { currency });
    const what = `${amtFormatted} · ${saved.transaction.payee}${catObj ? ` · ${catObj.name}` : ''}`;
    const sentence = saved.duplicate ? `Already captured: ${what}` : `${what}: tap to review`;

    if (wantsPlainText(req, url)) {
      return plainTextResponse(sentence);
    }

    return json({
      ok: true,
      duplicate: saved.duplicate,
      transaction: saved.transaction,
      parsed,
      matched_rules: applied.matchedRuleIds,
      sentence,
    });
  }

  return err('Not found', 404, 'not_found');
}

export async function handleCapture(req: Request): Promise<Response> {
  return serveCapture(req, adminClient());
}
