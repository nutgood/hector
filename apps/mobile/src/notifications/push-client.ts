import type { Api } from '@hector/client/api';
import { fetchVapidPublicKey, registerPushTarget, removePushTargets } from '@hector/client/inbox-api';
import { inboxHref } from '@hector/client/inbox-format';
import { base64UrlToBytes } from '@hector/client/notification-format';
import type { WebPushSubscription } from '@hector/protocol';
import { useEffect } from 'react';

export type PushState = 'unsupported' | 'unconfigured' | 'denied' | 'off' | 'on';

export const pushTransportLabel = 'Web Push';

const WORKER_URL = '/sw.js';

function supported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration('/');
  return registration === undefined ? null : registration.pushManager.getSubscription();
}

function subscriptionBody(subscription: PushSubscription): WebPushSubscription {
  const json = subscription.toJSON();
  return {
    endpoint: subscription.endpoint,
    expirationTime: subscription.expirationTime,
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
  };
}

export async function pushState(client: Api): Promise<PushState> {
  if (!supported()) {
    return 'unsupported';
  }
  if ((await fetchVapidPublicKey(client)) === null) {
    return 'unconfigured';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }
  return Notification.permission === 'granted' && (await currentSubscription()) !== null ? 'on' : 'off';
}

export async function enablePush(client: Api): Promise<PushState> {
  if (!supported()) {
    return 'unsupported';
  }
  const key = await fetchVapidPublicKey(client);
  if (key === null) {
    return 'unconfigured';
  }
  if ((await Notification.requestPermission()) !== 'granted') {
    return 'denied';
  }
  await navigator.serviceWorker.register(WORKER_URL, { scope: '/' });
  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(key) }));
  await registerPushTarget(client, { kind: 'webpush', subscription: subscriptionBody(subscription) });
  return 'on';
}

export async function disablePush(client: Api): Promise<PushState> {
  const subscription = supported() ? await currentSubscription() : null;
  await removePushTargets(client);
  await subscription?.unsubscribe();
  return 'off';
}

export function useNotificationTaps(open: (path: string) => void): void {
  useEffect(() => {
    if (!supported()) {
      return;
    }
    const onMessage = (event: MessageEvent<unknown>): void => {
      const data = event.data;
      if (typeof data !== 'object' || data === null) {
        return;
      }
      const { type, path } = data as { type?: unknown; path?: unknown };
      if (type !== 'hector.open' || typeof path !== 'string') {
        return;
      }
      open(inboxHref(path) ?? '/inbox');
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [open]);
}
