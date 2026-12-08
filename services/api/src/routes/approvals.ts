import { HttpError } from '@hector/core';
import { and, approvals, desc, eq, gt, notInArray, type SQL, withUser } from '@hector/db';
import {
  type Approval,
  ApprovalDecisionRequest,
  ApprovalKind,
  ApprovalList,
  ApprovalListQuery,
  ApprovalPayload,
  ApprovalResponse,
  ApprovalStatus,
  IdParam,
} from '@hector/protocol';
import { Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { readJson, readQuery } from '../http/validate';
import { archiveApprovalBlockers } from '../inbox/approvals';
import { defineRoutes } from '../openapi/route-spec';
import { openApprovalWhere, pendingCutoff } from '../tools/approvals';

export const approvalsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/approvals',
    operationId: 'approvalsList',
    summary: 'List the current user tool approvals, newest first',
    tag: 'approvals',
    auth: 'session',
    request: { query: ApprovalListQuery },
    responses: { 200: { description: 'Approvals', schema: ApprovalList } },
    errors: [400, 401],
  },
  {
    method: 'post',
    path: '/api/v1/approvals/:id',
    operationId: 'approvalsDecide',
    summary: 'Approve or deny a pending tool call',
    tag: 'approvals',
    auth: 'session',
    request: { params: IdParam, body: ApprovalDecisionRequest },
    responses: { 200: { description: 'The decided approval', schema: ApprovalResponse } },
    errors: [400, 401, 404, 409],
  },
]);

const LIST_LIMIT = 100;
// these approvals carry work the generic route can't do: storing a secret value, or installing a version
const RESOLVED_ELSEWHERE = ['secret', 'install'];

function mapApproval(row: typeof approvals.$inferSelect): Approval {
  return {
    id: row.id,
    threadId: row.threadId,
    messageId: row.messageId,
    kind: ApprovalKind.parse(row.kind),
    reason: row.reason,
    tool: row.tool,
    input: row.input,
    payload: row.payload === null ? null : (ApprovalPayload.safeParse(row.payload).data ?? null),
    runnerId: row.runnerId,
    tier: row.tier,
    tainted: row.tainted,
    status: ApprovalStatus.parse(row.status),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

export function approvalsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/approvals', requireSession(deps));
  routes.use('/api/v1/approvals/:id', requireSession(deps));

  routes.get('/api/v1/approvals', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
    const { status } = readQuery(c, ApprovalListQuery);
    const filters: SQL[] = [];
    if (status !== undefined) filters.push(eq(approvals.status, status));
    if (status === 'pending') filters.push(gt(approvals.createdAt, pendingCutoff(deps)));
    const rows = await withUser(deps.db.app, auth, (tx) =>
      tx
        .select()
        .from(approvals)
        .where(and(...filters))
        .orderBy(desc(approvals.createdAt))
        .limit(LIST_LIMIT),
    );
    return c.json(ApprovalList.parse({ items: rows.map(mapApproval) }));
  });

  routes.post('/api/v1/approvals/:id', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
    const { id } = IdParam.parse(c.req.param());
    const { decision } = await readJson(c, ApprovalDecisionRequest);
    const row = await withUser(deps.db.app, auth, async (tx) => {
      const now = deps.clock.now();
      const open = openApprovalWhere(deps, id);
      const updated = await tx
        .update(approvals)
        .set({ status: decision === 'approve' ? 'approved' : 'denied', decidedAt: now })
        .where(decision === 'approve' ? and(open, notInArray(approvals.kind, RESOLVED_ELSEWHERE)) : open)
        .returning();
      if (updated[0] !== undefined) {
        await archiveApprovalBlockers(tx, [id], now);
        return updated[0];
      }
      const existing = await tx
        .select({ kind: approvals.kind, status: approvals.status })
        .from(approvals)
        .where(eq(approvals.id, id))
        .limit(1);
      const found = existing[0];
      if (found === undefined) throw new HttpError(404, 'not_found', 'Approval not found');
      if (found.kind === 'secret' && found.status === 'pending') {
        throw new HttpError(409, 'conflict', 'Answer credential requests through the secrets endpoint');
      }
      if (found.kind === 'install' && found.status === 'pending') {
        throw new HttpError(409, 'conflict', 'Approve installs through the integrations endpoint');
      }
      throw new HttpError(409, 'conflict', 'Approval is already decided');
    });
    deps.wsHub.sendToUser(auth.userId, { type: 'approval', approvalId: id });
    return c.json(ApprovalResponse.parse({ approval: mapApproval(row) }));
  });

  return routes;
}
