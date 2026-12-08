import { and, approvals, eq, lt, messages } from '@hector/db';
import type { Deps } from '../deps';

const INTERRUPTED_AFTER_MS = 15 * 60 * 1000;

export async function sweepInterruptedTurns(deps: Deps): Promise<number> {
  const now = deps.clock.now();
  const cutoff = new Date(now.getTime() - INTERRUPTED_AFTER_MS);
  const rows = await deps.db.auth
    .update(messages)
    .set({ status: 'error', error: 'Interrupted' })
    .where(and(eq(messages.status, 'streaming'), lt(messages.createdAt, cutoff)))
    .returning({ id: messages.id });
  const expiredApprovals = await deps.db.auth
    .update(approvals)
    .set({ status: 'expired', decidedAt: now })
    .where(and(eq(approvals.status, 'pending'), lt(approvals.createdAt, cutoff)))
    .returning({ id: approvals.id });
  return rows.length + expiredApprovals.length;
}
