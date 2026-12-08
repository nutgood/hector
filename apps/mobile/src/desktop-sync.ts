import { type InboxPriority, InboxWsEvent } from '@hector/protocol';
import type { DesktopNotifyKind } from './desktop-bridge';

export function userSocketUrl(base: string): string {
  const root = base.replace(/\/+$/, '');
  const ws = root.replace(/^http(s?):\/\//i, (_match, secure: string) => `ws${secure.toLowerCase()}://`);
  return `${ws}/api/v1/ws`;
}

export function inboxFrame(data: unknown): InboxWsEvent | null {
  if (typeof data !== 'string') {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  const event = InboxWsEvent.safeParse(parsed);
  return event.success ? event.data : null;
}

export function notifyKind(priority: InboxPriority): DesktopNotifyKind {
  return priority === 'blocker' ? 'needs-you' : 'new';
}

// An open blocker usually also sits in the inbox as an unread item, so adding the two would count it twice.
export function badgeCount(unread: number, openBlockers: number): number {
  return Math.max(0, unread, openBlockers);
}

export function reconnectDelay(attempt: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, attempt));
}
