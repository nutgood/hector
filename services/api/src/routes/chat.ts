import type { ChatAttachment, ChatMessage } from '@hector/agent-core';
import { HttpError } from '@hector/core';
import { and, asc, attachments, desc, eq, inArray, messages, type Tx, threads, users, withUser } from '@hector/db';
import { IdParam, MessagePart, MessageRole, SendMessageRequest, StreamEvent } from '@hector/protocol';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { requireSession } from '../auth/require-session';
import { resolveChain } from '../chat/chain';
import { loadTurnTools, lockThread, markTurnCrashed, NEW_THREAD_TITLE, runTurn } from '../chat/engine';
import { loadProviderConfigs } from '../chat/providers';
import { limitReplayedScreenshots } from '../chat/replay';
import { beginTurn, cancelTurn } from '../chat/turns';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson } from '../http/validate';
import { defineRoutes } from '../openapi/route-spec';
import { readDefaultModelChain } from '../settings/instance';
import type { RunnerBinding } from '../tools/runner';
import { chainFromSettings } from './models';

export const chatRouteSpecs = defineRoutes([
  {
    method: 'post',
    path: '/api/v1/threads/:id/messages',
    operationId: 'threadsSendMessage',
    summary: 'Send a message and stream the assistant turn as server-sent events',
    tag: 'chat',
    auth: 'session',
    request: { params: IdParam, body: SendMessageRequest },
    responses: {
      200: {
        description: 'One data line per chat event until the turn ends',
        schema: StreamEvent,
        contentType: 'text/event-stream',
      },
    },
    errors: [400, 401, 404, 429],
  },
  {
    method: 'post',
    path: '/api/v1/threads/:id/cancel',
    operationId: 'threadsCancelTurn',
    summary: 'Cancel the in-flight turn for a thread on this pod, best effort',
    tag: 'chat',
    auth: 'session',
    request: { params: IdParam },
    responses: { 204: { description: 'Cancellation requested' } },
    errors: [401],
  },
]);

const TITLE_MAX_LENGTH = 60;

interface TurnPlan {
  threadModel: string | null;
  userChain: string[];
  instanceDefault: string[];
  setTitle: string | null;
  runner: RunnerBinding;
  bypassApprovals: boolean;
}

const historyColumns = {
  role: messages.role,
  content: messages.content,
  attachmentIds: messages.attachmentIds,
  parts: messages.parts,
};

interface HistoryRow {
  role: string;
  content: string;
  attachmentIds: string[];
  parts: unknown[];
}

function dbCtx(auth: AuthContext): { userId: string; role: 'admin' | 'member' } {
  return { userId: auth.userId, role: auth.role };
}

interface EventQueue {
  push(event: StreamEvent): void;
  close(): void;
  next(): Promise<StreamEvent | null>;
}

function createEventQueue(): EventQueue {
  const pending: StreamEvent[] = [];
  let closed = false;
  let wake: (() => void) | null = null;
  return {
    push(event): void {
      pending.push(event);
      wake?.();
      wake = null;
    },
    close(): void {
      closed = true;
      wake?.();
      wake = null;
    },
    async next(): Promise<StreamEvent | null> {
      for (;;) {
        const event = pending.shift();
        if (event !== undefined) {
          return event;
        }
        if (closed) {
          return null;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
}

async function planTurn(deps: Deps, auth: AuthContext, threadId: string, body: SendMessageRequest): Promise<TurnPlan> {
  return withUser(deps.db.app, dbCtx(auth), async (tx) => {
    const threadRows = await tx
      .select({ title: threads.title, model: threads.model, runnerId: threads.runnerId, cwd: threads.cwd })
      .from(threads)
      .where(eq(threads.id, threadId))
      .limit(1);
    const thread = threadRows[0];
    if (thread === undefined) {
      throw new HttpError(404, 'not_found', 'Thread not found');
    }
    const userRows = await tx
      .select({ settings: users.settings })
      .from(users)
      .where(eq(users.id, auth.userId))
      .limit(1);
    const userRow = userRows[0];
    if (userRow === undefined) {
      throw new HttpError(404, 'not_found', 'User not found');
    }
    const uniqueIds = [...new Set(body.attachmentIds)];
    if (uniqueIds.length > 0) {
      const owned = await tx.select({ id: attachments.id }).from(attachments).where(inArray(attachments.id, uniqueIds));
      if (owned.length !== uniqueIds.length) {
        throw new HttpError(400, 'bad_request', 'Unknown attachment id');
      }
    }
    const title = body.content.trim();
    return {
      threadModel: thread.model,
      userChain: chainFromSettings(userRow.settings),
      instanceDefault: await readDefaultModelChain(tx),
      setTitle: thread.title === NEW_THREAD_TITLE && title !== '' ? title.slice(0, TITLE_MAX_LENGTH) : null,
      runner: { runnerId: thread.runnerId, cwd: thread.cwd },
      bypassApprovals: userRow.settings.bypassApprovals === true,
    };
  });
}

async function toChatHistory(tx: Tx, rows: HistoryRow[]): Promise<ChatMessage[]> {
  const ids = [...new Set(rows.flatMap((row) => row.attachmentIds))];
  const found =
    ids.length === 0
      ? []
      : await tx
          .select({
            id: attachments.id,
            name: attachments.name,
            mediaType: attachments.mediaType,
            data: attachments.data,
          })
          .from(attachments)
          .where(inArray(attachments.id, ids));
  const byId = new Map(found.map((row) => [row.id, row]));
  const history: ChatMessage[] = [];
  for (const row of rows) {
    if (row.role === 'assistant' && row.parts.length > 0) {
      const parts = MessagePart.array().parse(row.parts);
      let assistant: Extract<ChatMessage, { role: 'assistant'; parts: unknown }>['parts'] = [];
      let results: Extract<ChatMessage, { role: 'tool' }>['results'] = [];
      for (const part of parts) {
        if (part.type === 'tool-result') {
          if (assistant.length > 0) {
            history.push({ role: 'assistant', parts: assistant });
            assistant = [];
          }
          const { thumbnail, thumbnailOmitted: _omitted, type: _type, ...result } = part;
          results.push(thumbnail === undefined ? result : { ...result, images: [thumbnail] });
        } else {
          if (results.length > 0) {
            history.push({ role: 'tool', results });
            results = [];
          }
          assistant.push(part);
        }
      }
      if (assistant.length > 0) history.push({ role: 'assistant', parts: assistant });
      if (results.length > 0) history.push({ role: 'tool', results });
    } else {
      history.push({
        role: MessageRole.parse(row.role),
        content: row.content,
        attachments:
          row.role === 'user'
            ? row.attachmentIds.flatMap<ChatAttachment>((id) => {
                const attachment = byId.get(id);
                return attachment === undefined
                  ? []
                  : [{ mediaType: attachment.mediaType, data: attachment.data, name: attachment.name }];
              })
            : [],
      });
    }
  }
  return limitReplayedScreenshots(history);
}

interface TurnStart {
  assistantId: string;
  history: ChatMessage[];
}

async function insertTurnMessages(
  deps: Deps,
  auth: AuthContext,
  threadId: string,
  body: SendMessageRequest,
): Promise<TurnStart> {
  return withUser(deps.db.app, dbCtx(auth), async (tx) => {
    await lockThread(tx, threadId);
    await tx.insert(messages).values({
      threadId,
      userId: auth.userId,
      role: 'user',
      content: body.content,
      attachmentIds: body.attachmentIds,
      status: 'complete',
    });
    const assistantRows = await tx
      .insert(messages)
      .values({ threadId, userId: auth.userId, role: 'assistant', content: '', status: 'streaming' })
      .returning({ id: messages.id });
    const assistant = assistantRows[0];
    if (assistant === undefined) {
      throw new HttpError(500, 'internal', 'Message insert returned no row');
    }
    await tx.update(threads).set({ updatedAt: deps.clock.now() }).where(eq(threads.id, threadId));
    const historyRows = await tx
      .select(historyColumns)
      .from(messages)
      .where(and(eq(messages.threadId, threadId), eq(messages.status, 'complete')))
      .orderBy(asc(messages.createdAt), desc(messages.role));
    return { assistantId: assistant.id, history: await toChatHistory(tx, historyRows) };
  });
}

export function chatRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use('/api/v1/threads/:id/messages', requireSession(deps));
  routes.use('/api/v1/threads/:id/cancel', requireSession(deps));

  routes.post('/api/v1/threads/:id/messages', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id: threadId } = IdParam.parse(c.req.param());
    const body = await readJson(c, SendMessageRequest);
    const plan = await planTurn(deps, auth, threadId, body);
    const providers = await loadProviderConfigs(deps, auth);
    const chain = resolveChain(plan.threadModel, plan.userChain, plan.instanceDefault, providers);
    if (chain.length === 0) {
      throw new HttpError(400, 'bad_request', 'No model configured');
    }
    const tools = await loadTurnTools(deps, auth, { ...plan, background: null, tainted: false });
    const slot = beginTurn(auth.userId, threadId);
    if (slot === null) {
      throw new HttpError(429, 'rate_limited', 'Too many concurrent chat turns');
    }
    const queue = createEventQueue();
    try {
      const started = await insertTurnMessages(deps, auth, threadId, body);
      void runTurn({
        deps,
        auth,
        threadId,
        assistantId: started.assistantId,
        chain,
        providers,
        history: started.history,
        query: body.content,
        setTitle: plan.setTitle,
        signal: slot.controller.signal,
        emit: (event) => queue.push(event),
        tools,
      })
        .catch((err: unknown) => markTurnCrashed({ deps, auth, threadId, assistantId: started.assistantId, err }))
        .finally(() => {
          queue.close();
          slot.release();
        });
    } catch (err) {
      slot.release();
      throw err;
    }
    return streamSSE(c, async (stream) => {
      for (;;) {
        const event = await queue.next();
        if (event === null) {
          return;
        }
        try {
          await stream.write(`data: ${JSON.stringify(event)}\n\n`);
        } catch {
          return;
        }
      }
    });
  });

  routes.post('/api/v1/threads/:id/cancel', async (c) => {
    const auth = c.var.auth;
    if (auth === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    const { id: threadId } = IdParam.parse(c.req.param());
    cancelTurn(auth.userId, threadId);
    return c.body(null, 204);
  });

  return routes;
}
