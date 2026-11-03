// Runs every minute (pg_cron → pg_net, see the tick migration). Works out which
// notifications are due for each user with a subscribed device and sends each one once.
//
// Adding a notification kind (budget alerts, bills due, IOU reminders): write a
// NotificationKind and add it to NOTIFICATION_KINDS. A kind only decides what is due right
// now and gives each message a stable key; claiming the key, sending and pruning dead
// devices happen here for all kinds.

import { adminClient, json, safeEqual, secret, serverError, vapidKeys, type Admin } from '../_shared/server.ts';
import { sendPush, type PushTarget } from '../_shared/webpush.ts';
import { APP_URL } from '../_shared/config.ts';
import { zonedNow, type ZonedNow } from '../_shared/core/dates.ts';

/** The slice of a user's profile a notification kind may rely on. */
export interface TickProfile {
  id: string;
  /** IANA timezone; every "due today / at 9am" decision is made in this zone. */
  timezone: string;
  base_currency: string;
  month_start_day: number;
  settings: Record<string, unknown>;
}

export interface TickContext {
  admin: Admin;
  userId: string;
  profile: TickProfile;
  /** Wall-clock date and minute-of-day in the user's timezone. */
  now: ZonedNow;
  nowMs: number;
  /** Keys already sent in the last few days. Skip these to avoid needless work. */
  sent: ReadonlySet<string>;
}

export interface DueNotification {
  /**
   * Unique per notification and per occurrence, for example `budget:<id>:<period>:80`.
   * It is the dedupe key in notification_log (user_id, key), so a restart or an
   * overlapping tick can never send the same message twice.
   */
  key: string;
  title: string;
  body: string;
  /** In-app path the tap opens. */
  url: string;
  /** Replaces an earlier notification with the same tag on the device. */
  tag: string;
  /** App badge count, if this kind wants to set one. */
  badge?: number;
  /** Seconds the push service may hold it for an offline device. Default 6 hours. */
  ttl?: number;
}

/** Decides what is due for one user right now. Must be pure of side effects except reads. */
export type NotificationKind = (ctx: TickContext) => Promise<DueNotification[]>;

/** Waves C (budgets), E (bills) and I (IOUs) register their kinds here. */
export const NOTIFICATION_KINDS: NotificationKind[] = [];

/** How far back sent keys are read; the log itself is pruned after 45 days. */
const DEDUPE_WINDOW_MS = 3 * 86_400_000;

let cronSecret: string | null = null;

async function authorized(req: Request, admin: Admin): Promise<boolean> {
  const given = req.headers.get('x-mf-cron') ?? '';
  if (!given) return false;
  cronSecret ??= await secret(admin, 'mf_cron_secret');
  return !!cronSecret && safeEqual(given, cronSecret);
}

async function runForUser(admin: Admin, profile: TickProfile, subs: Array<PushTarget & { id: string }>) {
  const userId = profile.id;
  const since = new Date(Date.now() - DEDUPE_WINDOW_MS).toISOString();
  const { data: log, error } = await admin.from('notification_log').select('key').eq('user_id', userId).gte('sent_at', since);
  if (error) throw error;

  const ctx: TickContext = {
    admin,
    userId,
    profile,
    now: zonedNow(profile.timezone),
    nowMs: Date.now(),
    sent: new Set((log ?? []).map((r) => r.key as string)),
  };

  const due: DueNotification[] = [];
  for (const kind of NOTIFICATION_KINDS) {
    try {
      due.push(...(await kind(ctx)).filter((m) => !ctx.sent.has(m.key)));
    } catch (err) {
      // One broken kind must not silence the others.
      console.error('tick kind', userId, err);
    }
  }
  if (!due.length) return { sent: 0 };

  // Claim keys first so overlapping ticks can never double-send.
  const { data: claimed, error: claimError } = await admin
    .from('notification_log')
    .upsert(due.map((m) => ({ user_id: userId, key: m.key })), { onConflict: 'user_id,key', ignoreDuplicates: true })
    .select('key');
  if (claimError) throw claimError;
  const claimedKeys = new Set((claimed ?? []).map((r) => r.key as string));
  const toSend = due.filter((m) => claimedKeys.has(m.key));
  if (!toSend.length) return { sent: 0 };

  const keys = await vapidKeys(admin);
  let delivered = 0;
  const dead = new Set<string>();
  for (const message of toSend) {
    const results = await Promise.all(
      subs.map((s) =>
        sendPush(s, { title: message.title, body: message.body, url: message.url, tag: message.tag, badge: message.badge }, keys, APP_URL, {
          ttl: message.ttl ?? 6 * 3600,
        }).then((r) => ({ id: s.id, r })),
      ),
    );
    for (const { id, r } of results) {
      if (r.ok) delivered++;
      else if (r.gone) dead.add(id);
      else console.warn('push failed', r.status, r.detail);
    }
  }
  if (dead.size) await admin.from('push_subscriptions').delete().eq('user_id', userId).in('id', [...dead]);
  return { sent: delivered, keys: toSend.map((m) => m.key) };
}

export async function handleTick(req: Request): Promise<Response> {
  const admin = adminClient();
  try {
    if (!(await authorized(req, admin))) return json({ error: 'Forbidden' }, { status: 403 });
    // Nothing registered yet: skip the database work the free tier would pay for every minute.
    if (!NOTIFICATION_KINDS.length) return json({ ok: true, at: new Date().toISOString(), results: {} });

    const { data: subs, error } = await admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth');
    if (error) throw error;
    const byUser = new Map<string, Array<PushTarget & { id: string }>>();
    for (const s of subs ?? []) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);
    if (!byUser.size) return json({ ok: true, at: new Date().toISOString(), results: {} });

    const { data: profiles, error: profileError } = await admin
      .from('profiles')
      .select('id, timezone, base_currency, month_start_day, settings')
      .in('id', [...byUser.keys()]);
    if (profileError) throw profileError;

    const results: Record<string, unknown> = {};
    for (const profile of (profiles ?? []) as TickProfile[]) {
      try {
        results[profile.id] = await runForUser(admin, profile, byUser.get(profile.id) ?? []);
      } catch (err) {
        console.error('tick user', profile.id, err);
        results[profile.id] = { error: 'failed' };
      }
    }
    return json({ ok: true, at: new Date().toISOString(), results });
  } catch (err) {
    return serverError('tick', err, 'Tick failed.');
  }
}
