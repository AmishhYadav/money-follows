/// <reference lib="webworker" />
// Money Follows service worker: offline app shell + push notifications.

import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html')));

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  badge?: number;
}

type BadgeNavigator = WorkerNavigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

self.addEventListener('push', (event) => {
  let data: PushPayload = {};
  try {
    data = (event.data?.json() as PushPayload) ?? {};
  } catch {
    data = { title: 'Money Follows', body: event.data?.text() ?? '' };
  }
  // iOS revokes push for apps that receive a push without showing a notification,
  // so always show one.
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(data.title || 'Money Follows', {
        body: data.body ?? '',
        tag: data.tag,
        data: { url: data.url ?? '/' },
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
      });
      const nav = self.navigator as BadgeNavigator;
      if (typeof data.badge === 'number') {
        if (data.badge > 0) await nav.setAppBadge?.(data.badge).catch(() => {});
        else await nav.clearAppBadge?.().catch(() => {});
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data as { url?: string } | undefined)?.url ?? '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        client.postMessage({ type: 'navigate', url: target });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
