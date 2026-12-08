import { and, type Db, inArray, inboxItems, isNull, type Tx } from '@hector/db';

export interface PendingApproval {
  id: string;
  userId: string;
  threadId: string;
  tool: string;
  createdAt: Date;
}

export async function postApprovalBlocker(tx: Tx, approval: PendingApproval): Promise<void> {
  await tx.insert(inboxItems).values({
    userId: approval.userId,
    kind: 'approval',
    priority: 'blocker',
    title: `Approve ${approval.tool}`,
    threadId: approval.threadId,
    approvalId: approval.id,
    createdAt: approval.createdAt,
  });
}

export async function archiveApprovalBlockers(db: Db | Tx, approvalIds: string[], now: Date): Promise<void> {
  if (approvalIds.length === 0) return;
  await db
    .update(inboxItems)
    .set({ archivedAt: now })
    .where(and(inArray(inboxItems.approvalId, approvalIds), isNull(inboxItems.archivedAt)));
}
