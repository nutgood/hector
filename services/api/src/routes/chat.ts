import {
  type ChatAttachment,
  type ChatMessage,
  type ModelRef,
  type ProviderConfig,
  runToolLoop,
  type TokenUsage,
  type ToolLoopEvent,
} from '@hector/agent-core';
import { HttpError } from '@hector/core';
import { and, asc, attachments, desc, eq, inArray, messages, type Tx, threads, users, withUser } from '@hector/db';
import { IdParam, MessagePart, MessageRole, SendMessageRequest, StreamEvent } from '@hector/protocol';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { requireSession } from '../auth/require-session';
import { loadProviderConfigs, type ProviderRuntimeConfig } from '../chat/providers';
import { buildSystemPrompt } from '../chat/recall';
import { beginTurn, cancelTurn, type TurnSlot } from '../chat/turns';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson } from '../http/validate';
import { createToolNamer } from '../mcp/names';
import { loadRemoteMcpTools } from '../mcp/remote';
import { defineRoutes } from '../openapi/route-spec';
import { runnerFetch } from '../runners/runner-fetch';
import { loadToolSettings } from '../settings/instance';
import { memoryTools } from '../tools/memory';
import { createToolExecutor, type ToolDefinition, type TurnToolSetup } from '../tools/registry';
import { loadRunnerTools, type RunnerBinding } from '../tools/runner';
import { webTools } from '../tools/web';
import { chainFromSettings, splitModelId } from './models';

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

const NEW_THREAD_TITLE = 'New chat';
const TITLE_MAX_LENGTH = 60;
const PROGRESS_WRITE_INTERVAL_MS = 1000;
const GENERIC_TURN_ERROR = 'Chat turn failed';
const CRASHED_TURN_ERROR = 'Internal error';

type MessageStatusValue = 'complete' | 'error' | 'cancelled';

interface TurnPlan {
  threadModel: string | null;
  userChain: string[];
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

function buildChain(threadModel: string | null, userChain: string[]): ModelRef[] {
  const seen = new Set<string>();
  const chain: ModelRef[] = [];
  for (const entry of [threadModel, ...userChain]) {
    if (entry === null || seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    const { providerId, modelId } = splitModelId(entry);
    chain.push({ providerId, modelId });
  }
  return chain;
}

function usableChain(chain: ModelRef[], configs: Map<string, ProviderRuntimeConfig>): ModelRef[] {
  return chain.filter((ref) => {
    const config = configs.get(ref.providerId);
    return config !== undefined && config.models.includes(ref.modelId);
  });
}

function modelConfigs(deps: Deps, configs: Map<string, ProviderRuntimeConfig>): Map<string, ProviderConfig> {
  const models = new Map<string, ProviderConfig>();
  for (const [id, config] of configs) {
    models.set(id, {
      id: config.id,
      kind: config.kind,
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      ...(config.runnerId === null ? {} : { fetch: runnerFetch(deps, config.runnerId) }),
    });
  }
  return models;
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
          results.push(part);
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
  return history;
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

async function writeProgress(deps: Deps, auth: AuthContext, assistantId: string, content: string): Promise<void> {
  try {
    await withUser(deps.db.app, dbCtx(auth), (tx) =>
      tx.update(messages).set({ content }).where(eq(messages.id, assistantId)),
    );
  } catch {
    deps.logger.warn({ assistantId }, 'chat progress write failed');
  }
}

export interface TurnOutcome {
  content: string;
  model: string | null;
  usage: TokenUsage | null;
  status: MessageStatusValue;
  error: string | null;
  parts?: MessagePart[];
}

interface FinalizeArgs {
  threadId: string;
  assistantId: string;
  setTitle: string | null;
}

type TerminalWrite = (deps: Deps, auth: AuthContext, args: FinalizeArgs, outcome: TurnOutcome) => Promise<void>;

const TERMINAL_WRITE_RETRY_DELAYS_MS = [100, 500];

async function writeTerminalTurn(
  deps: Deps,
  auth: AuthContext,
  args: FinalizeArgs,
  outcome: TurnOutcome,
): Promise<void> {
  await withUser(deps.db.app, dbCtx(auth), async (tx) => {
    await tx
      .update(messages)
      .set({
        content: outcome.content,
        parts: outcome.parts ?? [],
        model: outcome.model,
        status: outcome.status,
        error: outcome.error,
        usage:
          outcome.usage === null
            ? null
            : { inputTokens: outcome.usage.inputTokens, outputTokens: outcome.usage.outputTokens },
      })
      .where(eq(messages.id, args.assistantId));
    const threadRows = await tx
      .select({ title: threads.title })
      .from(threads)
      .where(eq(threads.id, args.threadId))
      .limit(1);
    const thread = threadRows[0];
    const patch: { updatedAt: Date; title?: string } = { updatedAt: deps.clock.now() };
    if (args.setTitle !== null && thread !== undefined && thread.title === NEW_THREAD_TITLE) {
      patch.title = args.setTitle;
    }
    await tx.update(threads).set(patch).where(eq(threads.id, args.threadId));
  });
}

export async function finalizeTurn(
  deps: Deps,
  auth: AuthContext,
  args: FinalizeArgs,
  outcome: TurnOutcome,
  write: TerminalWrite = writeTerminalTurn,
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await write(deps, auth, args, outcome);
      return;
    } catch (err) {
      const delayMs = TERMINAL_WRITE_RETRY_DELAYS_MS[attempt];
      if (delayMs === undefined) {
        throw err;
      }
      deps.logger.warn({ assistantId: args.assistantId, attempt: attempt + 1 }, 'chat terminal write retry');
      await Bun.sleep(delayMs);
    }
  }
}

export async function markTurnCrashed(args: {
  deps: Deps;
  auth: AuthContext;
  threadId: string;
  assistantId: string;
  err: unknown;
}): Promise<void> {
  args.deps.logger.error({ err: args.err, threadId: args.threadId, userId: args.auth.userId }, 'chat turn crashed');
  try {
    await withUser(args.deps.db.app, dbCtx(args.auth), (tx) =>
      tx.update(messages).set({ status: 'error', error: CRASHED_TURN_ERROR }).where(eq(messages.id, args.assistantId)),
    );
  } catch {
    args.deps.logger.error({ assistantId: args.assistantId }, 'chat turn crash marking failed');
  }
}

function clientToolOutput(output: unknown): unknown {
  const json = JSON.stringify(output) ?? 'null';
  const encoder = new TextEncoder();
  const bytes = encoder.encode(json);
  if (bytes.length <= 4096) return output;
  let end = 4093;
  let truncated = new TextDecoder().decode(bytes.slice(0, end));
  while (encoder.encode(JSON.stringify(truncated)).length > 4096) {
    end -= 1;
    truncated = new TextDecoder().decode(bytes.slice(0, end));
  }
  return truncated;
}

async function loadTurnTools(
  deps: Deps,
  auth: AuthContext,
  plan: TurnPlan,
): Promise<Omit<TurnToolSetup, 'threadId' | 'messageId'>> {
  const settings = await loadToolSettings(deps, auth);
  const mcp = { namer: createToolNamer(), trusted: new Set(settings.trustedMcpServers) };
  const definitions: ToolDefinition[] = [
    ...memoryTools,
    ...webTools(deps, settings.webSearch),
    ...(await loadRunnerTools(deps, auth, plan.runner, mcp)),
    ...(await loadRemoteMcpTools(deps, settings.mcpServers, mcp)),
  ];
  return { definitions, toolPolicy: settings.toolPolicy, bypassApprovals: plan.bypassApprovals };
}

interface RunTurnArgs {
  deps: Deps;
  auth: AuthContext;
  threadId: string;
  assistantId: string;
  chain: ModelRef[];
  providers: Map<string, ProviderRuntimeConfig>;
  history: ChatMessage[];
  query: string;
  setTitle: string | null;
  slot: TurnSlot;
  queue: EventQueue;
  tools: Omit<TurnToolSetup, 'threadId' | 'messageId'>;
}

async function runTurn(args: RunTurnArgs): Promise<void> {
  const { deps, auth, slot, queue } = args;
  let content = '';
  let model: string | null = null;
  let usage: TokenUsage | null = null;
  let status: MessageStatusValue = 'cancelled';
  let error: string | null = null;
  let lastWriteMs = 0;
  let progress = Promise.resolve();
  const parts: MessagePart[] = [];
  let started = false;
  try {
    const system = await buildSystemPrompt(deps, auth, args.query);
    const result = await runToolLoop({
      chain: args.chain,
      providers: modelConfigs(deps, args.providers),
      system,
      messages: args.history,
      tools: args.tools.definitions.map((tool) => tool.spec),
      executeTool: createToolExecutor(
        deps,
        auth,
        { ...args.tools, threadId: args.threadId, messageId: args.assistantId },
        { signal: slot.controller.signal, emit: (event) => queue.push(event) },
      ),
      maxSteps: deps.config.maxToolSteps,
      signal: slot.controller.signal,
      onProviderError: (info) =>
        deps.logger.warn({ model: info.model, status: info.status, name: info.name }, 'chat provider error'),
      onEvent: (event: ToolLoopEvent) => {
        if (event.type === 'start') {
          model = event.model;
          if (!started) {
            queue.push(event);
            started = true;
          }
        } else if (event.type === 'delta') {
          content += event.text;
          const previous = parts.at(-1);
          if (previous?.type === 'text') previous.text += event.text;
          else parts.push({ type: 'text', text: event.text });
          queue.push(event);
          const nowMs = deps.clock.now().getTime();
          if (nowMs - lastWriteMs >= PROGRESS_WRITE_INTERVAL_MS) {
            lastWriteMs = nowMs;
            const snapshot = content;
            progress = progress.then(() => writeProgress(deps, auth, args.assistantId, snapshot));
          }
        } else if (event.type === 'tool-call') {
          parts.push(event);
          queue.push(event);
        } else if (event.type === 'tool-result') {
          parts.push(event);
          queue.push({ ...event, output: clientToolOutput(event.output) });
        } else if (event.type === 'error') {
          error = event.message;
          queue.push(event);
        }
      },
    });
    model = result.finalModel;
    usage = result.stopReason === 'stop' || result.stopReason === 'max-steps' ? result.usage : null;
    status = result.stopReason === 'error' ? 'error' : result.stopReason === 'aborted' ? 'cancelled' : 'complete';
    if (result.stopReason === 'max-steps') {
      const note = `Stopped after ${deps.config.maxToolSteps} tool steps. Say "continue" to keep going.`;
      content += note;
      parts.push({ type: 'text', text: note });
      queue.push({ type: 'delta', text: note });
    }
    if (status === 'complete' && model !== null) queue.push({ type: 'finish', model, usage: result.usage });
  } catch {
    status = 'error';
    error = GENERIC_TURN_ERROR;
    deps.logger.error({ threadId: args.threadId, userId: auth.userId }, 'chat turn failed');
    queue.push({ type: 'error', message: GENERIC_TURN_ERROR });
  }
  try {
    await progress;
    await finalizeTurn(deps, auth, args, { content, model, usage, status, error, parts });
  } catch {
    deps.logger.error({ threadId: args.threadId, userId: auth.userId }, 'chat turn finalize failed');
  }
  queue.close();
  slot.release();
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
    const chain = usableChain(buildChain(plan.threadModel, plan.userChain), providers);
    if (chain.length === 0) {
      throw new HttpError(400, 'bad_request', 'No model configured');
    }
    const tools = await loadTurnTools(deps, auth, plan);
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
        slot,
        queue,
        tools,
      }).catch(async (err: unknown) => {
        await markTurnCrashed({ deps, auth, threadId, assistantId: started.assistantId, err });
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
