import type { InboxPriority, WebPushSubscription } from '@hector/protocol';

export type PushTarget =
  | { id: string; kind: 'expo'; token: string }
  | { id: string; kind: 'webpush'; subscription: WebPushSubscription };

export interface PushMessage {
  title: 'Hector';
  body: 'Needs you' | 'New in your inbox';
  data: { itemId: string };
}

export type PushResult = 'sent' | 'gone' | 'failed';

export interface PushTransport {
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

export type PushTransports = Partial<Record<PushTarget['kind'], PushTransport>>;

export function pushMessage(itemId: string, priority: InboxPriority): PushMessage {
  return {
    title: 'Hector',
    body: priority === 'blocker' ? 'Needs you' : 'New in your inbox',
    data: { itemId },
  };
}
