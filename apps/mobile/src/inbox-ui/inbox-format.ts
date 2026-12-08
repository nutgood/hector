import type { ApprovalKind, AttachmentInfo, InboxItem } from '@hector/protocol';
import { dateTime, fileSize } from '../chat-ui/format';

const TAKEOVER_PREFIX = 'Needs you:';
const CREDENTIAL_PREFIX = 'Needs a credential:';
const INSTALL_PREFIX = 'Install ';

export function isTakeover(item: InboxItem, approvalKinds?: ReadonlyMap<string, ApprovalKind>): boolean {
  if (item.kind !== 'approval') {
    return false;
  }
  const known = item.approvalId === null ? undefined : approvalKinds?.get(item.approvalId);
  return known === undefined ? item.title.startsWith(TAKEOVER_PREFIX) : known === 'takeover';
}

function isCredential(item: InboxItem, approvalKinds?: ReadonlyMap<string, ApprovalKind>): boolean {
  if (item.kind !== 'approval') {
    return false;
  }
  const known = item.approvalId === null ? undefined : approvalKinds?.get(item.approvalId);
  return known === undefined ? item.title.startsWith(CREDENTIAL_PREFIX) : known === 'secret';
}

function isInstall(item: InboxItem, approvalKinds?: ReadonlyMap<string, ApprovalKind>): boolean {
  if (item.kind !== 'approval') {
    return false;
  }
  const known = item.approvalId === null ? undefined : approvalKinds?.get(item.approvalId);
  return known === undefined ? item.title.startsWith(INSTALL_PREFIX) : known === 'install';
}

export function kindLabel(item: InboxItem, approvalKinds?: ReadonlyMap<string, ApprovalKind>): string {
  if (isTakeover(item, approvalKinds)) {
    return 'takeover';
  }
  if (isInstall(item, approvalKinds)) {
    return 'install';
  }
  return isCredential(item, approvalKinds) ? 'credential' : item.kind;
}

export function needsYou(item: InboxItem): boolean {
  return item.priority === 'blocker' && item.readAt === null;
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
