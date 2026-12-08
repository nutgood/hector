import { inboxHref } from '@hector/client/inbox-format';

export type NotificationTarget = { kind: 'item'; itemId: string } | { kind: 'inbox' };

export function notificationTarget(data: unknown): NotificationTarget {
  const itemId = typeof data === 'object' && data !== null ? (data as { itemId?: unknown }).itemId : undefined;
  if (typeof itemId !== 'string' || inboxHref(`/inbox/${itemId}`) === null) {
    return { kind: 'inbox' };
  }
  return { kind: 'item', itemId };
}
