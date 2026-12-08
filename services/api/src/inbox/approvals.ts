import { and, type Db, inArray, inboxItems, isNull, type Tx } from '@hector/db';
import type { ApprovalKind } from '@hector/protocol';

export interface PendingApproval {
  id: string;
  userId: string;
  threadId: string;
  kind: ApprovalKind;
  reason: string | null;
  tool: string;
  createdAt: Date;
}

function approvalBlockerTitle(approval: Pick<PendingApproval, 'kind' | 'reason' | 'tool'>): string {
  if (approval.kind === 'takeover') return `Needs you: ${approval.reason ?? 'browser'}`;
  return `Approve ${approval.tool}`;
}

export async function postApprovalBlocker(tx: Tx, approval: PendingApproval): Promise<void> {
  await tx.insert(inboxItems).values({
    userId: approval.userId,
    kind: 'approval',
    priority: 'blocker',
    title: approvalBlockerTitle(approval),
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
