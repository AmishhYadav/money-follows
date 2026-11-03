// Web Push subscription for this device.

import { API_URL } from '@/config';
import { supabase } from '@/data/supabase';
import { useDB } from '@/data/store';
import { deviceLabel, needsInstallForPush, supportsPush } from './platform';

export type PushState = 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on';

function decode(b64: string): Uint8Array {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

export async function pushState(): Promise<PushState> {
  if (needsInstallForPush()) return 'needs-install';
  if (!supportsPush()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

async function save(sub: PushSubscription) {
  const userId = useDB.getState().userId;
  const json = sub.toJSON();
  if (!userId || !json.keys?.p256dh || !json.keys.auth) return;
  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint: sub.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      device: deviceLabel(),
      last_seen_at: new Date().toISOString(),
    },
    { onConflict: 'endpoint' },
  );
  if (error) throw error;
}

/** Call straight from a tap: iOS only shows the permission prompt inside a user gesture. */
export async function enablePush(): Promise<PushState> {
  if (needsInstallForPush()) return 'needs-install';
  if (!supportsPush()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const res = await fetch(`${API_URL}/push`);
    const { publicKey } = await res.json();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decode(publicKey) as BufferSource });
  }
  await save(sub);
  return 'on';
}

export async function disablePush(): Promise<void> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

/** iOS sometimes drops subscriptions silently; re-save (or re-create) on every launch. */
export async function refreshPush(): Promise<void> {
  try {
    if (!supportsPush() || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const res = await fetch(`${API_URL}/push`);
      const { publicKey } = await res.json();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decode(publicKey) as BufferSource });
    }
    await save(sub);
  } catch (err) {
    console.warn('push refresh failed', err);
  }
}

export async function sendTestPush(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return 'Sign in first.';
  try {
    const res = await fetch(`${API_URL}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'test' }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return body.error ?? "Couldn't send a test.";
    return body.sent > 0 ? `Sent to ${body.sent} device${body.sent === 1 ? '' : 's'}.` : 'No device accepted it. Turn notifications off and on again.';
  } catch {
    return "Can't reach Money Follows right now.";
  }
}

export async function setBadge(count: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (count > 0) await nav.setAppBadge?.(count);
    else await nav.clearAppBadge?.();
  } catch {
    /* badges need notification permission on iOS */
  }
}
