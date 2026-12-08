import { HttpError } from '@hector/core';
import { and, desc, eq, inArray, inboxItems, pursuits, sql, type Tx } from '@hector/db';
import {
  InboxFeedback,
  type Pursuit,
  type PursuitDeliverable,
  type PursuitDetail,
  PursuitStatus,
  PursuitUsage,
} from '@hector/protocol';

export const PURSUIT_LIST_LIMIT = 100;

type PursuitRow = typeof pursuits.$inferSelect;

const emptyUsage: PursuitUsage = { inputTokens: 0, outputTokens: 0 };

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

export function toPursuit(row: PursuitRow): Pursuit {
  const usage = PursuitUsage.safeParse(row.usage);
  return {
    id: row.id,
    title: row.title,
    goal: row.goal,
    why: row.why,
    status: PursuitStatus.parse(row.status),
    parentId: row.parentId,
    depth: row.depth,
    threadId: row.threadId,
    runnerId: row.runnerId,
    model: row.model,
    steps: row.steps,
    usage: usage.success ? usage.data : emptyUsage,
    deliverableItemId: row.deliverableItemId,
    stopRequestedAt: iso(row.stopRequestedAt),
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
    error: row.error,
  };
}

export async function listPursuits(tx: Tx, status: PursuitStatus | undefined): Promise<Pursuit[]> {
  const rows = await tx
    .select()
    .from(pursuits)
    .where(status === undefined ? undefined : eq(pursuits.status, status))
    .orderBy(desc(pursuits.createdAt), desc(pursuits.id))
    .limit(PURSUIT_LIST_LIMIT);
  return rows.map(toPursuit);
}

function notFound(): never {
  throw new HttpError(404, 'not_found', 'Pursuit not found');
}

async function deliverableFor(tx: Tx, itemId: string | null): Promise<PursuitDeliverable | null> {
  if (itemId === null) return null;
  const rows = await tx
    .select({
      id: inboxItems.id,
      title: inboxItems.title,
      createdAt: inboxItems.createdAt,
      readAt: inboxItems.readAt,
      feedback: inboxItems.feedback,
    })
    .from(inboxItems)
    .where(eq(inboxItems.id, itemId))
    .limit(1);
  const row = rows[0];
  if (row === undefined) return null;
  const feedback = InboxFeedback.safeParse(row.feedback);
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    readAt: iso(row.readAt),
    feedback: feedback.success ? feedback.data : null,
  };
}

export async function getPursuitDetail(tx: Tx, id: string): Promise<PursuitDetail> {
  const rows = await tx.select().from(pursuits).where(eq(pursuits.id, id)).limit(1);
  const row = rows[0];
  if (row === undefined) notFound();
  const children = await tx
    .select()
    .from(pursuits)
    .where(eq(pursuits.parentId, id))
    .orderBy(desc(pursuits.createdAt), desc(pursuits.id));
  return {
    pursuit: toPursuit(row),
    children: children.map(toPursuit),
    deliverable: await deliverableFor(tx, row.deliverableItemId),
  };
}

export const stoppable = inArray(pursuits.status, ['queued', 'running']);

export function stopRequest(now: Date) {
  const at = sql`${now.toISOString()}::timestamptz`;
  const wasQueued = sql`${pursuits.status} = 'queued'`;
  return {
    stopRequestedAt: sql`coalesce(${pursuits.stopRequestedAt}, ${at})`,
    status: sql`case when ${wasQueued} then 'stopped' else ${pursuits.status} end`,
    finishedAt: sql`case when ${wasQueued} then ${at} else ${pursuits.finishedAt} end`,
  };
}

export async function stopPursuit(tx: Tx, id: string, now: Date): Promise<Pursuit> {
  const rows = await tx
    .update(pursuits)
    .set(stopRequest(now))
    .where(and(eq(pursuits.id, id), stoppable))
    .returning();
  const row = rows[0];
  if (row !== undefined) return toPursuit(row);
  const existing = await tx.select({ id: pursuits.id }).from(pursuits).where(eq(pursuits.id, id)).limit(1);
  if (existing[0] === undefined) notFound();
  throw new HttpError(409, 'conflict', 'Pursuit already finished');
}
