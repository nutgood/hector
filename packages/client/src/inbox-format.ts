import type { AttachmentInfo, InboxItem } from '@hector/protocol';
import { dateTime, fileSize } from './format';

export function isTakeover(item: InboxItem): boolean {
  return item.kind === 'approval' && item.approvalKind === 'takeover';
}

export function kindLabel(item: InboxItem): string {
  if (item.kind !== 'approval') {
    return item.kind;
  }
  if (item.approvalKind === 'takeover' || item.approvalKind === 'install') {
    return item.approvalKind;
  }
  return item.approvalKind === 'secret' ? 'credential' : item.kind;
}

// Resolving an approval archives its blocker, so an unarchived blocker is still pending whether or not it was read.
export function needsYou(item: Pick<InboxItem, 'priority' | 'archivedAt'>): boolean {
  return item.priority === 'blocker' && item.archivedAt === null;
}

export function splitInbox(items: InboxItem[]): { blockers: InboxItem[]; rest: InboxItem[] } {
  return { blockers: items.filter(needsYou), rest: items.filter((item) => !needsYou(item)) };
}

export function mergeItems(current: InboxItem[], next: InboxItem[]): InboxItem[] {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...next.filter((item) => !seen.has(item.id))];
}

export function replaceItem(items: InboxItem[], updated: InboxItem): InboxItem[] {
  return items.map((item) => (item.id === updated.id ? updated : item));
}

export function itemMeta(item: InboxItem, kind: string): string {
  const state =
    item.archivedAt !== null
      ? 'archived'
      : item.priority === 'blocker'
        ? 'needs you'
        : item.priority === 'timely'
          ? 'timely'
          : null;
  const base = `${kind} · ${dateTime(item.createdAt)}`;
  return state === null ? base : `${base} · ${state}`;
}

export function unreadLabel(count: number): string {
  return count > 99 ? '99+' : String(count);
}

export function inboxHref(path: string): string | null {
  const match = /^\/inbox\/([0-9a-f-]{36})$/i.exec(path.trim());
  return match === null ? null : `/inbox/${match[1]}`;
}

export function emptyBody(item: InboxItem, kind: string): string {
  if (kind === 'takeover') {
    return 'Hector handed the browser to you. Open the thread to take over, then hand it back.';
  }
  if (kind === 'credential') {
    return 'Hector asked for a credential. This request was already answered or has expired.';
  }
  if (kind === 'install') {
    return 'Hector asked to install an integration. This request was already answered or has expired.';
  }
  if (item.kind === 'approval') {
    return 'Hector is waiting for your decision in the thread.';
  }
  return 'Nothing more to show.';
}

export function attachmentMeta(attachment: AttachmentInfo): string {
  const subtype = attachment.mediaType.split('/')[1] ?? attachment.mediaType;
  return `${subtype === 'plain' ? 'text' : subtype} · ${fileSize(attachment.size)}`;
}

// The server writes the attachment names into pursuit bodies for push and digest text; the screen shows rows instead.
export function bodyWithoutAttachmentList(body: string, attachments: AttachmentInfo[]): string {
  if (attachments.length === 0) {
    return body;
  }
  const list = ['**Attachments**', ...attachments.map((attachment) => `- ${attachment.name}`)].join('\n');
  return body.endsWith(list) ? body.slice(0, -list.length).trimEnd() : body;
}

const FEEDBACK_KINDS = new Set<InboxItem['kind']>(['job', 'watch', 'heartbeat', 'system', 'pursuit']);

export function acceptsFeedback(item: Pick<InboxItem, 'kind'>): boolean {
  return FEEDBACK_KINDS.has(item.kind);
}

export function feedbackNote(item: Pick<InboxItem, 'kind'>): string {
  return item.kind === 'pursuit'
    ? 'Hector notes this in interests.md and leans on it for future Pursuits.'
    : 'Hector notes this in preferences.md and leans on it for future heartbeats.';
}

export function feedbackToast(feedback: InboxItem['feedback']): string {
  if (feedback === null) {
    return 'Feedback cleared';
  }
  return feedback === 'up' ? 'Noted: more like this' : 'Noted: less like this';
}

export function searchableInboxItems(items: InboxItem[], limit: number): InboxItem[] {
  const { blockers, rest } = splitInbox(items.filter((item) => item.archivedAt === null));
  return [...blockers, ...rest].slice(0, limit);
}
