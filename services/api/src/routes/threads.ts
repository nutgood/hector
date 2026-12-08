import { HttpError } from '@hector/core';
import { and, asc, attachments, desc, eq, inArray, messages, providers, type Tx, threads, withUser } from '@hector/db';
import {
  type AttachmentInfo,
  CreateThreadRequest,
  IdParam,
  type Message,
  MessagePart,
  MessageRole,
  MessageStatus,
  type Thread,
  ThreadDetail,
  ThreadList,
  ThreadResponse,
  TokenUsage,
  UpdateThreadRequest,
} from '@hector/protocol';
import { Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';
import { findUsableRunner } from '../tools/runner-access';
import { splitModelId } from './models';

export const threadsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/threads',
    operationId: 'threadsList',
    summary: 'List the current user threads',
    tag: 'chat',
    auth: 'session',
    responses: { 200: { description: 'Threads ordered by most recently updated', schema: ThreadList } },
    errors: [401],
  },
  {
    method: 'post',
    path: '/api/v1/threads',
    operationId: 'threadsCreate',
    summary: 'Create a thread',
    tag: 'chat',
    auth: 'session',
    request: { body: CreateThreadRequest },
    responses: { 201: { description: 'The created thread', schema: ThreadResponse } },
    errors: [400, 401],
  },
  {
    method: 'get',
    path: '/api/v1/threads/:id',
    operationId: 'threadsGet',
    summary: 'Get a thread with its messages',
    tag: 'chat',
    auth: 'session',
    request: { params: IdParam },
    responses: { 200: { description: 'The thread and its messages', schema: ThreadDetail } },
    errors: [401, 404],
  },
  {
    method: 'patch',
    path: '/api/v1/threads/:id',
    operationId: 'threadsUpdate',
    summary: 'Update a thread title, model, runner or working directory',
    tag: 'chat',
    auth: 'session',
    request: { params: IdParam, body: UpdateThreadRequest },
    responses: { 200: { description: 'The updated thread', schema: ThreadResponse } },
    errors: [400, 401, 404, 503],
  },
  {
    method: 'delete',
    path: '/api/v1/threads/:id',
    operationId: 'threadsDelete',
    summary: 'Delete a thread with its messages',
    tag: 'chat',
    auth: 'session',
    request: { params: IdParam },
    responses: { 204: { description: 'Thread deleted' } },
    errors: [401, 404],
  },
]);

const threadColumns = {
  id: threads.id,
  title: threads.title,
  model: threads.model,
  runnerId: threads.runnerId,
  cwd: threads.cwd,
  createdAt: threads.createdAt,
  updatedAt: threads.updatedAt,
};

const messageColumns = {
  id: messages.id,
  role: messages.role,
  content: messages.content,
  parts: messages.parts,
  attachmentIds: messages.attachmentIds,
  model: messages.model,
  status: messages.status,
  error: messages.error,
  usage: messages.usage,
  createdAt: messages.createdAt,
};

type ThreadRow = {
  id: string;
  title: string;
  model: string | null;
  runnerId: string | null;
  cwd: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type MessageRow = {
  id: string;
  role: string;
  content: string;
  parts: unknown[];
  attachmentIds: string[];
  model: string | null;
  status: string;
  error: string | null;
  usage: Record<string, unknown> | null;
  createdAt: Date;
};

function mapThread(row: ThreadRow): Thread {
  return {
    id: row.id,
    title: row.title,
    model: row.model,
    runnerId: row.runnerId,
    cwd: row.cwd,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapMessage(row: MessageRow, attachmentsById: Map<string, AttachmentInfo>): Message {
  const usage = TokenUsage.nullable().safeParse(row.usage);
  return {
    id: row.id,
    role: MessageRole.parse(row.role),
    content: row.content,
    parts: MessagePart.array().parse(row.parts),
    attachments: row.attachmentIds.flatMap((attachmentId) => {
      const info = attachmentsById.get(attachmentId);
      return info === undefined ? [] : [info];
    }),
    model: row.model,
    status: MessageStatus.parse(row.status),
    error: row.error,
    usage: usage.success ? usage.data : null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function assertModelEnabled(tx: Tx, model: string): Promise<void> {
  const { providerId, modelId } = splitModelId(model);
  const rows = await tx
    .select({ id: providers.id, models: providers.models })
    .from(providers)
    .where(and(eq(providers.id, providerId), eq(providers.enabled, true)))
    .limit(1);
  const row = rows[0];
  if (row === undefined || !row.models.includes(modelId)) {
    throw new HttpError(400, 'validation_failed', `Model ${model} is not from an enabled provider`);
  }
}

async function selectThread(tx: Tx, id: string): Promise<ThreadRow> {
  const rows = await tx.select(threadColumns).from(threads).where(eq(threads.id, id)).limit(1);
  const row = rows[0];
  if (row === undefined) {
    throw new HttpError(404, 'not_found', 'Thread not found');
  }
  return row;
}

async function attachmentInfos(tx: Tx, rows: MessageRow[]): Promise<Map<string, AttachmentInfo>> {
  const ids = [...new Set(rows.flatMap((row) => row.attachmentIds))];
  if (ids.length === 0) {
    return new Map();
  }
  const found = await tx
    .select({ id: attachments.id, name: attachments.name, mediaType: attachments.mediaType, size: attachments.size })
    .from(attachments)
    .where(inArray(attachments.id, ids));
  return new Map(
    found.map((row) => [row.id, { id: row.id, name: row.name, mediaType: row.mediaType, size: row.size }]),
  );
}

export function threadsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const auth = (c: { var: { auth?: AuthContext } }): AuthContext => {
    const context = c.var.auth;
    if (context === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    return context;
  };

  routes.use('/api/v1/threads', requireSession(deps));
  routes.use('/api/v1/threads/:id', requireSession(deps));

  routes.get('/api/v1/threads', async (c) => {
    const actor = auth(c);
    const rows = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx) =>
      tx.select(threadColumns).from(threads).orderBy(desc(threads.updatedAt)),
    );
    return c.json(ThreadList.parse({ items: rows.map(mapThread) }));
  });

  routes.post('/api/v1/threads', async (c) => {
    const actor = auth(c);
    const body = await readJson(c, CreateThreadRequest);
    const row = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, async (tx) => {
      if (body.model !== undefined) {
        await assertModelEnabled(tx, body.model);
      }
      const inserted = await tx
        .insert(threads)
        .values({ userId: actor.userId, title: body.title ?? 'New chat', model: body.model ?? null })
        .returning(threadColumns);
      const created = inserted[0];
      if (created === undefined) {
        throw new HttpError(500, 'internal', 'Thread insert returned no row');
      }
      return created;
    });
    return c.json(ThreadResponse.parse({ thread: mapThread(row) }), 201);
  });

  routes.get('/api/v1/threads/:id', async (c) => {
    const actor = auth(c);
    const { id } = IdParam.parse(c.req.param());
    const detail = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, async (tx) => {
      const thread = await selectThread(tx, id);
      const rows = await tx
        .select(messageColumns)
        .from(messages)
        .where(eq(messages.threadId, id))
        .orderBy(asc(messages.createdAt), desc(messages.role));
      const byId = await attachmentInfos(tx, rows);
      return { thread: mapThread(thread), messages: rows.map((row) => mapMessage(row, byId)) };
    });
    return c.json(ThreadDetail.parse(detail));
  });

  async function resolveRunner(
    actor: AuthContext,
    threadId: string,
    requested: string | null | undefined,
  ): Promise<string | null | undefined> {
    if (requested === undefined || requested === null) return requested;
    if (requested === 'sandbox') {
      const sandbox = deps.sandbox;
      if (sandbox === undefined) throw new HttpError(400, 'validation_failed', 'Sandbox runners are not enabled');
      await withUser(deps.db.app, actor, (tx) => selectThread(tx, threadId));
      return sandbox.bind({ ownerId: actor.userId, threadId });
    }
    const runner = await findUsableRunner(deps, actor, requested);
    const boundElsewhere = runner?.threadId !== null && runner?.threadId !== threadId;
    const foreignSandbox =
      runner?.kind === 'sandbox' &&
      (runner.ownerId !== actor.userId || boundElsewhere || runner.integrationId !== null);
    if (runner === null || foreignSandbox) throw new HttpError(400, 'validation_failed', 'Runner is not available');
    return requested;
  }

  routes.patch('/api/v1/threads/:id', async (c) => {
    const actor = auth(c);
    const { id } = IdParam.parse(c.req.param());
    const body = await readJson(c, UpdateThreadRequest);
    const runnerId = await resolveRunner(actor, id, body.runnerId);
    const row = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, async (tx) => {
      const current = await selectThread(tx, id);
      const patch: { title?: string; model?: string | null; runnerId?: string | null; cwd?: string | null } = {};
      if (body.title !== undefined) {
        patch.title = body.title;
      }
      if (body.model !== undefined) {
        if (body.model !== null) {
          await assertModelEnabled(tx, body.model);
        }
        patch.model = body.model;
      }
      if (runnerId !== undefined) patch.runnerId = runnerId;
      if (body.cwd !== undefined) patch.cwd = body.cwd;
      if (Object.keys(patch).length === 0) {
        return current;
      }
      const updated = await tx.update(threads).set(patch).where(eq(threads.id, id)).returning(threadColumns);
      const next = updated[0];
      if (next === undefined) {
        throw new HttpError(404, 'not_found', 'Thread not found');
      }
      return next;
    });
    return c.json(ThreadResponse.parse({ thread: mapThread(row) }));
  });

  routes.delete('/api/v1/threads/:id', async (c) => {
    const actor = auth(c);
    const { id } = IdParam.parse(c.req.param());
    const deleted = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx) =>
      tx.delete(threads).where(eq(threads.id, id)).returning({ id: threads.id }),
    );
    if (deleted.length === 0) {
      throw new HttpError(404, 'not_found', 'Thread not found');
    }
    await deps.sandbox?.destroyForThread({ ownerId: actor.userId, threadId: id });
    return c.body(null, 204);
  });

  return routes;
}
