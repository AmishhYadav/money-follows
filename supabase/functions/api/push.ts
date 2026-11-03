// Web Push for the signed-in owner's devices.
// GET  → { publicKey } for PushManager.subscribe (keys are created on first use).
// POST → (signed in) one of
//   { action: "subscribe", endpoint, p256dh, auth, device? }  save this device
//   { action: "unsubscribe", endpoint }                       forget this device
//   { action: "test" }                                        notify every device
// The app currently saves and removes subscriptions straight through row-level security;
// the subscribe and unsubscribe actions are the same writes for callers that can't.

import { adminClient, json, preflight, requestUser, serverError, vapidKeys } from '../_shared/server.ts';
import { sendPush } from '../_shared/webpush.ts';
import { APP_NAME, APP_URL } from '../_shared/config.ts';

const B64URL_RE = /^[A-Za-z0-9_-]{8,512}$/;

export async function handlePush(req: Request): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  const admin = adminClient();

  try {
    if (req.method === 'GET') {
      const keys = await vapidKeys(admin);
      return json({ publicKey: keys.publicKey }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
    }
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405 });

    const user = await requestUser(req, admin);
    if (!user) return json({ error: 'Sign in first.' }, { status: 401 });
    const body = await req.json().catch(() => ({}));

    if (body?.action === 'subscribe') {
      const endpoint = String(body.endpoint ?? '');
      const p256dh = String(body.p256dh ?? '');
      const auth = String(body.auth ?? '');
      if (!endpoint.startsWith('https://') || endpoint.length > 2048 || !B64URL_RE.test(p256dh) || !B64URL_RE.test(auth)) {
        return json({ error: 'That subscription is not valid.' }, { status: 400 });
      }
      const device = String(body.device ?? '').trim().slice(0, 80) || null;
      const { error } = await admin.from('push_subscriptions').upsert(
        { user_id: user.id, endpoint, p256dh, auth, device, last_seen_at: new Date().toISOString() },
        { onConflict: 'endpoint' },
      );
      if (error) throw error;
      return json({ ok: true });
    }

    if (body?.action === 'unsubscribe') {
      const endpoint = String(body.endpoint ?? '');
      if (!endpoint) return json({ error: 'Send the endpoint to remove.' }, { status: 400 });
      const { error } = await admin.from('push_subscriptions').delete().eq('user_id', user.id).eq('endpoint', endpoint);
      if (error) throw error;
      return json({ ok: true });
    }

    if (body?.action !== 'test') return json({ error: 'Unknown action' }, { status: 400 });

    const { data: subs, error } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth, device')
      .eq('user_id', user.id);
    if (error) throw error;
    if (!subs?.length) return json({ error: 'No device has notifications turned on yet.' }, { status: 404 });

    const keys = await vapidKeys(admin);
    const results = await Promise.all(
      subs.map(async (s) => {
        const r = await sendPush(
          s,
          { title: 'Notifications are on', body: `${APP_NAME} will nudge you about budgets, bills and money owed.`, url: '/', tag: 'mf-test' },
          keys,
          APP_URL,
        );
        if (r.gone) await admin.from('push_subscriptions').delete().eq('id', s.id).eq('user_id', user.id);
        return { device: s.device, ok: r.ok, status: r.status, detail: r.detail };
      }),
    );
    return json({ sent: results.filter((r) => r.ok).length, results });
  } catch (err) {
    return serverError('push', err, 'Something went wrong on the server.');
  }
}
