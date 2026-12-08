import { and, approvals, eq, gt, type Tx, withUser } from '@hector/db';
import type { ApprovalKind, ApprovalOutcome, ApprovalPayload, ApprovalRunner, StreamEvent } from '@hector/protocol';
import type { ApprovalTiming, Deps } from '../deps';
import type { UserContext } from '../http/env';
import { archiveApprovalBlockers, postApprovalBlocker } from '../inbox/approvals';
import { deliverNewItem } from '../inbox/dispatch';
import type { Tier } from './policy';

export const defaultApprovalTiming: ApprovalTiming = { pollMs: 1000, timeoutMs: 15 * 60 * 1000 };

export interface ApprovalAsk {
  threadId: string;
  messageId: string;
  tool: string;
  input: unknown;
  tier: Tier;
  tainted: boolean;
  runner: ApprovalRunner | null;
  kind?: ApprovalKind;
  reason?: string;
  payload?: ApprovalPayload;
}

export type ApprovalWait = ApprovalOutcome | 'cancelled';

export function approvalTiming(deps: Deps): ApprovalTiming {
  return deps.approvalTiming ?? defaultApprovalTiming;
}

export function pendingCutoff(deps: Deps): Date {
  return new Date(deps.clock.now().getTime() - approvalTiming(deps).timeoutMs);
}

export function openApprovalWhere(deps: Deps, id: string) {
  return and(eq(approvals.id, id), eq(approvals.status, 'pending'), gt(approvals.createdAt, pendingCutoff(deps)));
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

function settledStatus(status: string): ApprovalOutcome | null {
  return status === 'approved' || status === 'denied' || status === 'expired' ? status : null;
}

async function readStatus(tx: Tx, id: string): Promise<ApprovalOutcome | null> {
  const rows = await tx.select({ status: approvals.status }).from(approvals).where(eq(approvals.id, id)).limit(1);
  const row = rows[0];
  return row === undefined ? 'expired' : settledStatus(row.status);
}

async function expire(deps: Deps, auth: UserContext, id: string): Promise<ApprovalOutcome> {
  return withUser(deps.db.app, auth, async (tx) => {
    const now = deps.clock.now();
    await tx
      .update(approvals)
      .set({ status: 'expired', decidedAt: now })
      .where(and(eq(approvals.id, id), eq(approvals.status, 'pending')));
    await archiveApprovalBlockers(tx, [id], now);
    return (await readStatus(tx, id)) ?? 'expired';
  });
}

interface InsertedApproval {
  approvalId: string;
  itemId: string;
}

async function insertApproval(
  deps: Deps,
  auth: UserContext,
  ask: ApprovalAsk,
  createdAt: Date,
): Promise<InsertedApproval> {
  const kind = ask.kind ?? 'tool';
  const reason = ask.reason ?? null;
  return withUser(deps.db.app, auth, async (tx) => {
    const rows = await tx
      .insert(approvals)
      .values({
        userId: auth.userId,
        threadId: ask.threadId,
        messageId: ask.messageId,
        kind,
        reason,
        tool: ask.tool,
        input: ask.input,
        payload: ask.payload ?? null,
        runnerId: ask.runner?.id ?? null,
        tier: ask.tier,
        tainted: ask.tainted,
        createdAt,
      })
      .returning({ id: approvals.id });
    const row = rows[0];
    if (row === undefined) throw new Error('approval insert returned no row');
    const itemId = await postApprovalBlocker(tx, {
      id: row.id,
      userId: auth.userId,
      threadId: ask.threadId,
      kind,
      reason,
      tool: ask.tool,
      createdAt,
    });
    return { approvalId: row.id, itemId };
  });
}

async function waitForDecision(
  deps: Deps,
  auth: UserContext,
  id: string,
  createdAt: Date,
  signal: AbortSignal,
): Promise<ApprovalWait> {
  const timing = approvalTiming(deps);
  for (;;) {
    if (signal.aborted) {
      await expire(deps, auth, id);
      return 'cancelled';
    }
    const status = await withUser(deps.db.app, auth, (tx) => readStatus(tx, id));
    if (status !== null) return status;
    if (deps.clock.now().getTime() - createdAt.getTime() >= timing.timeoutMs) return expire(deps, auth, id);
    await abortableSleep(timing.pollMs, signal);
  }
}

export async function requestApproval(
  deps: Deps,
  auth: UserContext,
  ask: ApprovalAsk,
  opts: { signal: AbortSignal; emit(event: StreamEvent): void },
): Promise<ApprovalWait> {
  const createdAt = deps.clock.now();
  const { approvalId, itemId } = await insertApproval(deps, auth, ask, createdAt);
  opts.emit({
    type: 'approval-request',
    approvalId,
    kind: ask.kind ?? 'tool',
    reason: ask.reason ?? null,
    tool: ask.tool,
    input: ask.input,
    payload: ask.payload ?? null,
    tier: ask.tier,
    tainted: ask.tainted,
    runner: ask.runner,
  });
  deps.wsHub.sendToUser(auth.userId, { type: 'approval', approvalId });
  await deliverNewItem(deps, auth, itemId);
  const outcome = await waitForDecision(deps, auth, approvalId, createdAt, opts.signal);
  opts.emit({ type: 'approval-resolved', approvalId, decision: outcome === 'cancelled' ? 'expired' : outcome });
  deps.wsHub.sendToUser(auth.userId, { type: 'approval', approvalId });
  return outcome;
}
