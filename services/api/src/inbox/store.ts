import { HttpError } from '@hector/core';
import {
  and,
  approvals,
  attachments,
  count,
  desc,
  eq,
  inArray,
  inboxItems,
  isNull,
  or,
  type SQL,
  sql,
  type Tx,
} from '@hector/db';
import {
  ApprovalKind,
  type AttachmentInfo,
  InboxFeedback,
  type InboxItem,
  InboxItemKind,
  type InboxListQuery,
  type InboxPage,
  type InboxPatch,
  InboxPriority,
} from '@hector/protocol';
import { z } from 'zod';
import { appendFeedbackPreference, feedbackPath } from './feedback';

type InboxRow = typeof inboxItems.$inferSelect;

const InboxCursor = z.object({ pinned: z.union([z.literal(0), z.literal(1)]), at: z.iso.datetime(), id: z.uuid() });
type InboxCursor = z.infer<typeof InboxCursor>;

const pinned =
  sql<number>`(case when ${inboxItems.priority} = 'blocker' and ${inboxItems.archivedAt} is null then 1 else 0 end)`.mapWith(
    Number,
  );

export function encodeInboxCursor(cursor: InboxCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeInboxCursor(raw: string): InboxCursor {
  try {
    return InboxCursor.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    throw new HttpError(400, 'validation_failed', 'Invalid cursor');
  }
}

interface RelatedInfo {
  attachments: Map<string, AttachmentInfo>;
  approvalKinds: Map<string, ApprovalKind>;
}

function toInboxItem(row: InboxRow, related: RelatedInfo): InboxItem {
  return {
    id: row.id,
    kind: InboxItemKind.parse(row.kind),
    title: row.title,
    body: row.body,
    threadId: row.threadId,
    jobId: row.jobId,
    approvalId: row.approvalId,
    approvalKind: row.approvalId === null ? null : (related.approvalKinds.get(row.approvalId) ?? null),
    priority: InboxPriority.parse(row.priority),
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    feedback: row.feedback === null ? null : InboxFeedback.parse(row.feedback),
    attachments: (row.attachmentIds ?? []).flatMap((id) => related.attachments.get(id) ?? []),
  };
}

async function attachmentInfos(tx: Tx, rows: InboxRow[]): Promise<Map<string, AttachmentInfo>> {
  const ids = [...new Set(rows.flatMap((row) => row.attachmentIds ?? []))];
  if (ids.length === 0) return new Map();
  const found = await tx
    .select({ id: attachments.id, name: attachments.name, mediaType: attachments.mediaType, size: attachments.size })
    .from(attachments)
    .where(inArray(attachments.id, ids));
  return new Map(found.map((info) => [info.id, info]));
}

async function approvalKinds(tx: Tx, rows: InboxRow[]): Promise<Map<string, ApprovalKind>> {
  const ids = [...new Set(rows.flatMap((row) => (row.approvalId === null ? [] : [row.approvalId])))];
  if (ids.length === 0) return new Map();
  const found = await tx
    .select({ id: approvals.id, kind: approvals.kind })
    .from(approvals)
    .where(inArray(approvals.id, ids));
  return new Map(
    found.flatMap((approval) => {
      const kind = ApprovalKind.safeParse(approval.kind);
      return kind.success ? [[approval.id, kind.data] as const] : [];
    }),
  );
}

async function relatedInfo(tx: Tx, rows: InboxRow[]): Promise<RelatedInfo> {
  return { attachments: await attachmentInfos(tx, rows), approvalKinds: await approvalKinds(tx, rows) };
}

async function toInboxItems(tx: Tx, rows: InboxRow[]): Promise<InboxItem[]> {
  const related = await relatedInfo(tx, rows);
  return rows.map((row) => toInboxItem(row, related));
}

async function toOneInboxItem(tx: Tx, row: InboxRow): Promise<InboxItem> {
  return toInboxItem(row, await relatedInfo(tx, [row]));
}

export async function getInboxItem(tx: Tx, id: string): Promise<InboxItem> {
  const rows = await tx.select().from(inboxItems).where(eq(inboxItems.id, id)).limit(1);
  const row = rows[0];
  if (row === undefined) throw new HttpError(404, 'not_found', 'Inbox item not found');
  return toOneInboxItem(tx, row);
}

export async function listInbox(tx: Tx, query: InboxListQuery): Promise<InboxPage> {
  const filters: SQL[] = [isNull(inboxItems.archivedAt)];
  if (query.status === 'unread') {
    const pending = or(isNull(inboxItems.readAt), eq(inboxItems.priority, 'blocker'));
    if (pending !== undefined) filters.push(pending);
  }
  if (query.cursor !== undefined) {
    const cursor = decodeInboxCursor(query.cursor);
    filters.push(
      sql`(${pinned}, ${inboxItems.createdAt}, ${inboxItems.id}) < (${cursor.pinned}::int, ${cursor.at}::timestamptz, ${cursor.id}::uuid)`,
    );
  }
  const rows = await tx
    .select({ item: inboxItems, pinned })
    .from(inboxItems)
    .where(and(...filters))
    .orderBy(desc(pinned), desc(inboxItems.createdAt), desc(inboxItems.id))
    .limit(query.limit + 1);
  const pageRows = rows.slice(0, query.limit);
  const last = pageRows.at(-1);
  return {
    items: await toInboxItems(
      tx,
      pageRows.map((row) => row.item),
    ),
    nextCursor:
      rows.length > query.limit && last !== undefined
        ? encodeInboxCursor({
            pinned: last.pinned === 1 ? 1 : 0,
            at: last.item.createdAt.toISOString(),
            id: last.item.id,
          })
        : null,
    unreadCount: await countUnread(tx),
  };
}

async function countUnread(tx: Tx): Promise<number> {
  const rows = await tx
    .select({ unread: count() })
    .from(inboxItems)
    .where(and(isNull(inboxItems.archivedAt), isNull(inboxItems.readAt)));
  return rows[0]?.unread ?? 0;
}

function stampOnce(
  column: typeof inboxItems.readAt | typeof inboxItems.archivedAt,
  on: boolean,
  now: Date,
): SQL | null {
  return on ? sql`coalesce(${column}, ${now.toISOString()}::timestamptz)` : null;
}

export interface PatchedInboxItem {
  item: InboxItem;
  preferencesFileId: string | null;
}

export async function patchInboxItem(
  tx: Tx,
  userId: string,
  id: string,
  patch: InboxPatch,
  now: Date,
): Promise<PatchedInboxItem> {
  const previousRows = await tx
    .select({ feedback: inboxItems.feedback, title: inboxItems.title, kind: inboxItems.kind })
    .from(inboxItems)
    .where(eq(inboxItems.id, id))
    .limit(1)
    .for('update');
  const previous = previousRows[0];
  if (previous === undefined) throw new HttpError(404, 'not_found', 'Inbox item not found');
  const changes: Partial<Record<'readAt' | 'archivedAt', SQL | null>> & { feedback?: string | null } = {};
  if (patch.read !== undefined) changes.readAt = stampOnce(inboxItems.readAt, patch.read, now);
  if (patch.archived !== undefined) changes.archivedAt = stampOnce(inboxItems.archivedAt, patch.archived, now);
  if (patch.feedback !== undefined) changes.feedback = patch.feedback;
  const rows =
    Object.keys(changes).length === 0
      ? await tx.select().from(inboxItems).where(eq(inboxItems.id, id)).limit(1)
      : await tx.update(inboxItems).set(changes).where(eq(inboxItems.id, id)).returning();
  const row = rows[0];
  if (row === undefined) throw new HttpError(404, 'not_found', 'Inbox item not found');
  const feedback = patch.feedback;
  if (feedback === undefined || feedback === null || feedback === previous.feedback) {
    return { item: await toOneInboxItem(tx, row), preferencesFileId: null };
  }
  const file = await appendFeedbackPreference(tx, {
    userId,
    feedback,
    title: previous.title,
    now,
    path: feedbackPath(InboxItemKind.parse(previous.kind)),
  });
  return { item: await toOneInboxItem(tx, row), preferencesFileId: file.id };
}

export async function markAllRead(tx: Tx, now: Date): Promise<void> {
  await tx
    .update(inboxItems)
    .set({ readAt: now })
    .where(and(isNull(inboxItems.readAt), isNull(inboxItems.archivedAt)));
}
