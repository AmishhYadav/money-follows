// The single owner's account.
// GET    → { ownerExists }
// POST   → { email, password, name?, timezone? } creates the owner (once, ever).
// DELETE → (signed in) { confirm: "DELETE", scope: "data" | "account" }
//          "data" wipes every finance row and receipt but keeps the sign-in, so the app
//          returns to first-run setup; "account" also deletes the login itself.

import { adminClient, json, preflight, requestUser, serverError, type Admin } from '../_shared/server.ts';
import { isValidTimeZone } from '../_shared/core/dates.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Private bucket; every object lives under `<user_id>/`. */
const RECEIPTS_BUCKET = 'receipts';

/**
 * Every table keyed by user_id, children before parents. All foreign keys cascade or set
 * null, so the order only saves Postgres from pointless set-null rewrites on the big
 * tables (transactions) when their accounts and categories go first.
 */
const OWNER_TABLES = [
  'shares',
  'transaction_lines',
  'attachments',
  'goal_moves',
  'budget_overrides',
  'group_members',
  'settlements',
  'transactions',
  'templates',
  'rules',
  'insights',
  'share_links',
  'budgets',
  'recurrings',
  'loans',
  'goals',
  'payees',
  'groups',
  'people',
  'categories',
  'accounts',
  'payment_modes',
  'net_worth_snapshots',
  'push_subscriptions',
  'access_tokens',
  'notification_log',
] as const;

async function ownerExists(admin: Admin): Promise<boolean> {
  const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (error) throw error;
  return data.users.length > 0;
}

/** Every object path under `<prefix>/`, descending into sub-folders (entries without an id). */
async function listReceiptPaths(admin: Admin, prefix: string, depth = 0): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.storage.from(RECEIPTS_BUCKET).list(prefix, { limit: 1000, offset });
    if (error) throw new Error(`list receipts: ${error.message}`);
    if (!data?.length) break;
    for (const entry of data) {
      if (entry.id) paths.push(`${prefix}/${entry.name}`);
      else if (depth < 3) paths.push(...(await listReceiptPaths(admin, `${prefix}/${entry.name}`, depth + 1)));
    }
    if (data.length < 1000) break;
  }
  return paths;
}

async function eraseReceipts(admin: Admin, userId: string): Promise<number> {
  const paths = await listReceiptPaths(admin, userId);
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await admin.storage.from(RECEIPTS_BUCKET).remove(paths.slice(i, i + 100));
    if (error) throw new Error(`remove receipts: ${error.message}`);
  }
  return paths.length;
}

/**
 * Hard-delete everything the user owns. Receipts go first: a database row that outlives
 * its file is harmless, but a file left behind after the account is gone could never be
 * found again. Safe to repeat if a step fails halfway.
 */
async function eraseData(admin: Admin, userId: string): Promise<{ receipts: number }> {
  const receipts = await eraseReceipts(admin, userId);
  for (const table of OWNER_TABLES) {
    const { error } = await admin.from(table).delete().eq('user_id', userId);
    if (error) throw new Error(`erase ${table}: ${error.message}`);
  }
  // The profile row is the sign-in's settings; reset it so setup runs again.
  const { error } = await admin
    .from('profiles')
    .update({
      base_currency: 'INR',
      number_format: 'indian',
      month_start_day: 1,
      week_start: 1,
      upi_id: null,
      upi_name: null,
      settings: {},
      onboarded_at: null,
    })
    .eq('id', userId);
  if (error) throw new Error(`reset profile: ${error.message}`);
  return { receipts };
}

async function createOwner(req: Request, admin: Admin): Promise<Response> {
  const body = await req.json().catch(() => null);
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');
  const name = String(body?.name ?? '').trim().slice(0, 80);
  const timezone = String(body?.timezone ?? '');

  if (!EMAIL_RE.test(email)) return json({ error: 'Enter a valid email address.' }, { status: 400 });
  if (password.length < 8) return json({ error: 'Use at least 8 characters for your password.' }, { status: 400 });
  if (new TextEncoder().encode(password).length > 72) return json({ error: 'That password is too long.' }, { status: 400 });
  if (await ownerExists(admin)) return json({ error: 'This Money Follows already has an account. Sign in instead.' }, { status: 409 });

  const { error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: name || null, timezone: isValidTimeZone(timezone) ? timezone : 'Asia/Kolkata' },
    app_metadata: { mf_role: 'owner' },
  });
  if (error) {
    // The database guard also refuses a second user, which is how a race shows up here.
    const taken = /already/i.test(error.message);
    return json(
      { error: taken ? 'This Money Follows already has an account. Sign in instead.' : "Couldn't create the account. Try again." },
      { status: taken ? 409 : 400 },
    );
  }
  return json({ ok: true });
}

async function erase(req: Request, admin: Admin): Promise<Response> {
  const user = await requestUser(req, admin);
  if (!user) return json({ error: 'Sign in first.' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const scope = body?.scope;
  if (scope !== 'data' && scope !== 'account') return json({ error: 'Choose what to delete: "data" or "account".' }, { status: 400 });
  // An explicit typed word so a stray request can never wipe a ledger.
  if (body?.confirm !== 'DELETE') return json({ error: 'Send confirm: "DELETE" to go ahead.' }, { status: 400 });

  const { receipts } = await eraseData(admin, user.id);
  if (scope === 'account') {
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw new Error(`delete user: ${error.message}`);
  }
  return json({ ok: true, scope, receipts });
}

export async function handleAccount(req: Request): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  const admin = adminClient();

  try {
    if (req.method === 'GET') return json({ ownerExists: await ownerExists(admin) });
    if (req.method === 'POST') return await createOwner(req, admin);
    if (req.method === 'DELETE') return await erase(req, admin);
    return json({ error: 'Method not allowed' }, { status: 405 });
  } catch (err) {
    return serverError('account', err);
  }
}
