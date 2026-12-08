import type { InboxItem, InboxPage, InboxPatch, PushTargetRegister } from '@hector/protocol';
import { InboxItemResponse, InboxPage as InboxPageSchema, VapidPublicKey } from '@hector/protocol';
import { type Api, ApiError } from './api';

export type InboxStatus = 'unread' | 'all';

export function listInbox(
  client: Api,
  status: InboxStatus,
  cursor?: string | null,
  limit?: number,
): Promise<InboxPage> {
  const params = new URLSearchParams({ status });
  if (cursor !== undefined && cursor !== null) {
    params.set('cursor', cursor);
  }
  if (limit !== undefined) {
    params.set('limit', String(limit));
  }
  return client.request(`/inbox?${params.toString()}`, 'GET', InboxPageSchema);
}

export function fetchUnreadCount(client: Api): Promise<number> {
  return listInbox(client, 'unread', null, 1).then((page) => page.unreadCount);
}

export function patchInboxItem(client: Api, id: string, patch: InboxPatch): Promise<InboxItem> {
  return client
    .request(`/inbox/${encodeURIComponent(id)}`, 'PATCH', InboxItemResponse, patch)
    .then((data) => data.item);
}

export function getInboxItem(client: Api, id: string): Promise<InboxItem> {
  return client.request(`/inbox/${encodeURIComponent(id)}`, 'GET', InboxItemResponse).then((data) => data.item);
}

export async function openInboxItem(client: Api, id: string): Promise<InboxItem> {
  const item = await getInboxItem(client, id);
  return item.readAt === null ? patchInboxItem(client, id, { read: true }) : item;
}

export function markAllRead(client: Api): Promise<void> {
  return client.requestVoid('/inbox/read-all', 'POST');
}

export function registerPushTarget(client: Api, target: PushTargetRegister): Promise<void> {
  return client.requestVoid('/me/push-targets', 'POST', target);
}

export function removePushTargets(client: Api): Promise<void> {
  return client.requestVoid('/me/push-targets', 'DELETE');
}

export async function fetchVapidPublicKey(client: Api): Promise<string | null> {
  try {
    const data = await client.request('/push/vapid-public-key', 'GET', VapidPublicKey);
    return data.publicKey;
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 404) {
      return null;
    }
    throw cause;
  }
}
