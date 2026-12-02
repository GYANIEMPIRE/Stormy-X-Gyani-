import {precacheAndRoute, type PrecacheEntry} from 'workbox-precaching';

interface SWNotificationData {
  url?: string;
  requestId?: string;
}

interface SWNotificationInstance {
  data?: SWNotificationData;
  close: () => void;
}

interface SWPushMessageData {
  json: () => unknown;
  text: () => string;
}

interface SWExtendableEvent extends Event {
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SWPushEvent extends SWExtendableEvent {
  data?: SWPushMessageData | null;
}

interface SWNotificationEvent extends SWExtendableEvent {
  notification: SWNotificationInstance;
}

interface SWWindowClient {
  url: string;
  focus: () => Promise<SWWindowClient>;
  navigate?: (url: string) => Promise<SWWindowClient | null>;
}

interface SWGlobalScope {
  __WB_MANIFEST: Array<PrecacheEntry | string>;
  location: Location;
  skipWaiting: () => Promise<void>;
  clients: {
    claim: () => Promise<void>;
    matchAll: (options?: {
      type?: 'window' | 'worker' | 'sharedworker' | 'all';
      includeUncontrolled?: boolean;
    }) => Promise<SWWindowClient[]>;
    openWindow: (url: string) => Promise<SWWindowClient | null>;
  };
  registration: {
    showNotification: (
      title: string,
      options?: {
        body?: string;
        icon?: string;
        badge?: string;
        tag?: string;
        renotify?: boolean;
        requireInteraction?: boolean;
        silent?: boolean;
        vibrate?: number[];
        data?: SWNotificationData;
      }
    ) => Promise<void>;
  };
  addEventListener: {
    (type: 'install', listener: (event: SWExtendableEvent) => void): void;
    (type: 'activate', listener: (event: SWExtendableEvent) => void): void;
    (type: 'push', listener: (event: SWPushEvent) => void): void;
    (type: 'notificationclick', listener: (event: SWNotificationEvent) => void): void;
  };
}

const sw = self as unknown as SWGlobalScope;

const manifest = (self as unknown as SWGlobalScope).__WB_MANIFEST;
if (Array.isArray(manifest)) {
  precacheAndRoute(manifest);
}

sw.addEventListener('install', (event) => {
  event.waitUntil(sw.skipWaiting());
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener('push', (event) => {
  let title = 'Team Tornado';
  let body =
    'Your Request Successfully Submitted!\nReceived by Team Tornado — processing your case right away.\nThank you, bye take care!';
  let url = sw.location.origin;
  let requestId = '';
  let icon = '/assets/aistudio/IMG_20261128_022038_147_f8f5f559.jpg';

  if (event.data) {
    try {
      const parsed = event.data.json() as Partial<{
        title: string;
        body: string;
        url: string;
        requestId: string;
        icon: string;
      }>;
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.title === 'string' && parsed.title.trim()) {
          title = parsed.title;
        }
        if (typeof parsed.body === 'string' && parsed.body.trim()) {
          body = parsed.body;
        }
        if (typeof parsed.url === 'string' && parsed.url.trim()) {
          url = parsed.url;
        }
        if (typeof parsed.requestId === 'string') {
          requestId = parsed.requestId;
        }
        if (typeof parsed.icon === 'string' && parsed.icon.trim()) {
          icon = parsed.icon;
        }
      }
    } catch {
      const rawText = event.data.text();
      if (rawText) {
        body = rawText;
      }
    }
  }

  event.waitUntil(
    (async () => {
      await sw.registration.showNotification(title, {
        body,
        icon,
        badge: '/pwa-badge.png',
        tag: requestId ? `team-tornado-${requestId}` : 'team-tornado-portal',
        renotify: true,
        requireInteraction: false,
        silent: false,
        vibrate: [200, 100, 200],
        data: {url, requestId},
      });
      if (requestId && typeof BroadcastChannel !== 'undefined') {
        try {
          const ch = new BroadcastChannel('tt-push-sync');
          ch.postMessage({type: 'TT_PUSH_SHOWN', requestId});
          ch.close();
        } catch {
          // Ignore BroadcastChannel errors
        }
      }
    })()
  );
});

sw.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = event.notification.data?.url || sw.location.origin || '/';

  event.waitUntil(
    (async () => {
      const targetOrigin = (() => {
        try {
          return new URL(targetUrl, sw.location.origin).origin;
        } catch {
          return sw.location.origin;
        }
      })();

      const allClients = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of allClients) {
        try {
          if (new URL(client.url).origin === targetOrigin) {
            await client.focus();
            if (typeof client.navigate === 'function' && client.url !== targetUrl) {
              await client.navigate(targetUrl).catch(() => null);
            }
            return;
          }
        } catch {
          // Continue searching clients
        }
      }

      await sw.clients.openWindow(targetUrl);
    })()
  );
});
