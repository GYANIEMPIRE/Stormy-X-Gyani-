import type {RequestCategory, TargetType} from '../types/requests.ts';
import {apiFetch} from './api.ts';

export const PORTAL_NOTIFICATION_TITLE = 'Team Tornado';
export const PORTAL_NOTIFICATION_ICON = '/pwa-192x192.png';
export const PORTAL_PAYMENT_CONFIRMED_MESSAGE =
  'Your request appeal has been successfully received. Our Team Tornado will review & Action';

const TRACKED_REQUESTS_KEY = 'tt_tracked_requests_v1';
const NOTIFIED_PREFIX = 'tt_notified_v1_';

export interface NotificationDetailsPayload {
  requestId: string;
  fullName: string;
  requestType: RequestCategory;
  targetType: TargetType;
}

export function formatPortalNotificationBody(_details?: NotificationDetailsPayload): string {
  return PORTAL_PAYMENT_CONFIRMED_MESSAGE;
}

export function getTrackedRequestsForNotification(): NotificationDetailsPayload[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TRACKED_REQUESTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NotificationDetailsPayload[]) : [];
  } catch {
    return [];
  }
}

export function saveTrackedRequestForNotification(details: NotificationDetailsPayload): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getTrackedRequestsForNotification().filter(
      (item) => item.requestId !== details.requestId
    );
    const next = [details, ...existing].slice(0, 15);
    window.localStorage.setItem(TRACKED_REQUESTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export function hasRequestNotificationDelivered(requestId: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${NOTIFIED_PREFIX}${requestId}`) === '1';
  } catch {
    return false;
  }
}

export function markRequestNotificationDelivered(requestId: string): void {
  if (typeof window === 'undefined' || !requestId) return;
  try {
    window.localStorage.setItem(`${NOTIFIED_PREFIX}${requestId}`, '1');
  } catch {
    // Ignore storage errors
  }
}

export interface DeviceNotificationStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  isEmbeddedIframe: boolean;
  isIOS: boolean;
  isStandalone: boolean;
}

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getDeviceNotificationStatus(): DeviceNotificationStatus {
  if (typeof window === 'undefined') {
    return {
      supported: false,
      permission: 'unsupported',
      isEmbeddedIframe: false,
      isIOS: false,
      isStandalone: false,
    };
  }

  const ua = window.navigator.userAgent.toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (ua.includes('macintosh') && navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as {standalone?: boolean}).standalone === true;
  const supported = 'Notification' in window;
  const permission: NotificationPermission | 'unsupported' = supported
    ? Notification.permission
    : 'unsupported';

  return {
    supported,
    permission,
    isEmbeddedIframe: isEmbeddedInIframe(),
    isIOS,
    isStandalone,
  };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function requestNotificationPermissionSync(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return Promise.resolve('unsupported');
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Promise.resolve(Notification.permission);
  }
  try {
    return Notification.requestPermission().catch(() => Notification.permission);
  } catch {
    return Promise.resolve('unsupported');
  }
}

async function getActiveServiceWorkerRegistration(
  timeoutMs = 4000
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) {
      return existing;
    }
    const readyPromise = navigator.serviceWorker.ready;
    const timeoutPromise = new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), timeoutMs);
    });
    return await Promise.race([readyPromise, timeoutPromise]);
  } catch {
    return null;
  }
}

export async function subscribeDeviceForRequestPush(requestId: string): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }

  try {
    const registration = await getActiveServiceWorkerRegistration(4000);
    if (!registration?.pushManager) {
      return false;
    }

    const keyRes = await apiFetch('/api/push/vapid-public-key');
    const keyData = (await keyRes.json().catch(() => null)) as {
      ok?: boolean;
      publicKey?: string;
    } | null;

    if (!keyRes.ok || !keyData?.ok || !keyData.publicKey) {
      return false;
    }

    const expectedServerKey = urlBase64ToUint8Array(keyData.publicKey);
    let subscription = await registration.pushManager.getSubscription();
    if (subscription?.options?.applicationServerKey) {
      const currentBytes = new Uint8Array(subscription.options.applicationServerKey);
      const mismatch =
        currentBytes.length !== expectedServerKey.length ||
        currentBytes.some((b, idx) => b !== expectedServerKey[idx]);
      if (mismatch) {
        await subscription.unsubscribe().catch(() => false);
        subscription = null;
      }
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedServerKey,
      });
    }

    const saveRes = await apiFetch('/api/push/subscribe', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        requestId,
        siteUrl: window.location.origin,
        subscription: subscription.toJSON(),
      }),
    });

    return saveRes.ok;
  } catch {
    return false;
  }
}

export async function registerRequestPushSubscription(
  requestId: string,
  permissionPromise?: Promise<NotificationPermission | 'unsupported'>
): Promise<boolean> {
  let permission: NotificationPermission | 'unsupported' = 'unsupported';
  if (permissionPromise) {
    permission = await permissionPromise;
  } else if (typeof window !== 'undefined' && 'Notification' in window) {
    permission = Notification.permission;
  }

  if (permission !== 'granted') {
    return false;
  }

  return subscribeDeviceForRequestPush(requestId);
}

export async function syncStoredRequestsPushSubscriptions(): Promise<void> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return;
  }

  const tracked = getTrackedRequestsForNotification();
  for (const item of tracked) {
    if (!hasRequestNotificationDelivered(item.requestId)) {
      await subscribeDeviceForRequestPush(item.requestId);
    }
  }
}

export async function triggerConfirmationDeviceNotification(
  details: NotificationDetailsPayload,
  permissionPromise?: Promise<NotificationPermission | 'unsupported'>
): Promise<boolean> {
  const siteUrl = typeof window !== 'undefined' ? window.location.origin : '/';

  let permission: NotificationPermission | 'unsupported' = 'unsupported';
  if (permissionPromise) {
    permission = await permissionPromise;
  } else if (typeof window !== 'undefined' && 'Notification' in window) {
    permission = Notification.permission;
  }

  if (permission !== 'granted') {
    return false;
  }

  const body = formatPortalNotificationBody(details);
  const notificationOptions = {
    body,
    icon: PORTAL_NOTIFICATION_ICON,
    badge: '/pwa-badge.png',
    tag: `team-tornado-${details.requestId}`,
    renotify: true,
    requireInteraction: false,
    silent: false,
    vibrate: [200, 100, 200],
    data: {
      url: siteUrl,
      requestId: details.requestId,
    },
  } as NotificationOptions;

  try {
    const registration = await getActiveServiceWorkerRegistration(4000);
    if (registration && typeof registration.showNotification === 'function') {
      await registration.showNotification(PORTAL_NOTIFICATION_TITLE, notificationOptions);
      markRequestNotificationDelivered(details.requestId);
      return true;
    }
  } catch {
    // Fallback to Notification constructor below
  }

  try {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      const n = new Notification(PORTAL_NOTIFICATION_TITLE, notificationOptions);
      n.onclick = () => {
        try {
          window.focus();
          if (window.location.origin !== siteUrl) {
            window.location.assign(siteUrl);
          }
        } catch {
          // Ignore focus navigation error
        }
        n.close();
      };
      markRequestNotificationDelivered(details.requestId);
      return true;
    }
  } catch {
    // Fallback blocked
  }

  return false;
}

export async function checkAndTriggerConfirmedNotifications(): Promise<void> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return;
  }

  const tracked = getTrackedRequestsForNotification().filter(
    (item) => !hasRequestNotificationDelivered(item.requestId)
  );
  if (tracked.length === 0) return;

  try {
    const idsParam = tracked.map((item) => encodeURIComponent(item.requestId)).join(',');
    const res = await apiFetch(`/api/requests/confirmed-status?ids=${idsParam}`);
    if (!res.ok) return;
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      confirmedIds?: string[];
    } | null;

    if (!data?.ok || !Array.isArray(data.confirmedIds) || data.confirmedIds.length === 0) {
      return;
    }

    const confirmedSet = new Set(data.confirmedIds);
    for (const item of tracked) {
      if (confirmedSet.has(item.requestId) && !hasRequestNotificationDelivered(item.requestId)) {
        await triggerConfirmationDeviceNotification(item);
      }
    }
  } catch {
    // Ignore transient network errors during background poll
  }
}
