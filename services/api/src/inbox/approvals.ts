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
  if (approval.kind === 'secret') return `Needs a credential: ${approval.reason ?? approval.tool}`;
  if (approval.kind === 'install') return `Install ${approval.reason ?? 'an integration'}?`;
  return `Approve ${approval.tool}`;
}

export async function postApprovalBlocker(tx: Tx, approval: PendingApproval): Promise<string> {
  const rows = await tx
    .insert(inboxItems)
    .values({
      userId: approval.userId,
      kind: 'approval',
      priority: 'blocker',
      title: approvalBlockerTitle(approval),
      threadId: approval.threadId,
      approvalId: approval.id,
      createdAt: approval.createdAt,
    })
    .returning({ id: inboxItems.id });
  const row = rows[0];
  if (row === undefined) throw new Error('inbox insert returned no row');
  return row.id;
}

export async function archiveApprovalBlockers(db: Db | Tx, approvalIds: string[], now: Date): Promise<void> {
  if (approvalIds.length === 0) return;
  await db
    .update(inboxItems)
    .set({ archivedAt: now })
    .where(and(inArray(inboxItems.approvalId, approvalIds), isNull(inboxItems.archivedAt)));
}
