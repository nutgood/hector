import { and, eq, lt, messages } from '@hector/db';
import type { Deps } from '../deps';

const INTERRUPTED_AFTER_MS = 15 * 60 * 1000;

export async function sweepInterruptedTurns(deps: Deps): Promise<number> {
  const cutoff = new Date(deps.clock.now().getTime() - INTERRUPTED_AFTER_MS);
  const rows = await deps.db.auth
    .update(messages)
    .set({ status: 'error', error: 'Interrupted' })
    .where(and(eq(messages.status, 'streaming'), lt(messages.createdAt, cutoff)))
    .returning({ id: messages.id });
  return rows.length;
}
