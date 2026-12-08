import {
  type ChatMessage,
  type ModelRef,
  type ProviderConfig,
  runToolLoop,
  type TokenUsage,
  type ToolImage,
  type ToolLoopEvent,
} from '@hector/agent-core';
import { eq, messages, threads, withUser } from '@hector/db';
import { type MessagePart, type StreamEvent, ToolThumbnail } from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { createToolNamer } from '../mcp/names';
import { loadRemoteMcpTools } from '../mcp/remote';
import { splitModelId } from '../routes/models';
import { runnerFetch } from '../runners/runner-fetch';
import { loadToolSettings } from '../settings/instance';
import { withBrowserGuidance } from '../tools/browser';
import { loadInstalledTools } from '../tools/installed-integrations';
import { integrationTools } from '../tools/integrations';
import { backgroundTools, jobToolsFor } from '../tools/jobs';
import { memoryTools } from '../tools/memory';
import { pursuitToolsFor } from '../tools/pursuits';
import { type BackgroundTurn, createToolExecutor, type ToolDefinition, type TurnToolSetup } from '../tools/registry';
import { loadRunnerTools, type RunnerBinding } from '../tools/runner';
import { secretsRequestTool } from '../tools/secrets';
import { webTools } from '../tools/web';
import type { ProviderRuntimeConfig } from './providers';
import { buildSystemPrompt } from './recall';

export const NEW_THREAD_TITLE = 'New chat';
const PROGRESS_WRITE_INTERVAL_MS = 1000;
const GENERIC_TURN_ERROR = 'Chat turn failed';
const CRASHED_TURN_ERROR = 'Internal error';

type MessageStatusValue = 'complete' | 'error' | 'cancelled';

export function buildChain(threadModel: string | null, userChain: string[]): ModelRef[] {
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

export function usableChain(chain: ModelRef[], configs: Map<string, ProviderRuntimeConfig>): ModelRef[] {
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

async function writeProgress(deps: Deps, auth: UserContext, assistantId: string, content: string): Promise<void> {
  try {
    await withUser(deps.db.app, auth, (tx) => tx.update(messages).set({ content }).where(eq(messages.id, assistantId)));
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

type TerminalWrite = (deps: Deps, auth: UserContext, args: FinalizeArgs, outcome: TurnOutcome) => Promise<void>;

const TERMINAL_WRITE_RETRY_DELAYS_MS = [100, 500];

async function writeTerminalTurn(
  deps: Deps,
  auth: UserContext,
  args: FinalizeArgs,
  outcome: TurnOutcome,
): Promise<void> {
  await withUser(deps.db.app, auth, async (tx) => {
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
  auth: UserContext,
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
  auth: UserContext;
  threadId: string;
  assistantId: string;
  err: unknown;
}): Promise<void> {
  args.deps.logger.error({ err: args.err, threadId: args.threadId, userId: args.auth.userId }, 'chat turn crashed');
  try {
    await withUser(args.deps.db.app, args.auth, (tx) =>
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

type ToolResultPart = Extract<MessagePart, { type: 'tool-result' }>;

export function thumbnailFields(
  images: ToolImage[] | undefined,
): Pick<ToolResultPart, 'thumbnail' | 'thumbnailOmitted'> {
  const first = images?.[0];
  if (first === undefined) return {};
  const thumbnail = ToolThumbnail.safeParse(first);
  return thumbnail.success ? { thumbnail: thumbnail.data } : { thumbnailOmitted: true };
}

export interface TurnToolOptions {
  runner: RunnerBinding;
  bypassApprovals: boolean;
  background: BackgroundTurn | null;
  tainted: boolean;
}

export type TurnTools = Omit<TurnToolSetup, 'threadId' | 'messageId'>;

export async function loadTurnTools(deps: Deps, auth: UserContext, options: TurnToolOptions): Promise<TurnTools> {
  const settings = await loadToolSettings(deps, auth);
  const mcp = { namer: createToolNamer(), trusted: new Set(settings.trustedMcpServers) };
  const definitions: ToolDefinition[] = [
    ...memoryTools,
    secretsRequestTool,
    ...integrationTools,
    ...jobToolsFor(options.background),
    ...(options.background === null ? [] : backgroundTools),
    ...pursuitToolsFor(options.background),
    ...webTools(deps, settings.webSearch),
    ...(await loadRunnerTools(deps, auth, options.runner, mcp)),
    ...(await loadRemoteMcpTools(deps, settings.mcpServers, mcp)),
    ...(await loadInstalledTools(deps, auth)),
  ];
  return {
    definitions,
    toolPolicy: settings.toolPolicy,
    bypassApprovals: options.bypassApprovals,
    background: options.background,
    tainted: options.tainted,
  };
}

export interface RunTurnArgs {
  deps: Deps;
  auth: UserContext;
  threadId: string;
  assistantId: string;
  chain: ModelRef[];
  providers: Map<string, ProviderRuntimeConfig>;
  history: ChatMessage[];
  query: string;
  setTitle: string | null;
  signal: AbortSignal;
  emit(event: StreamEvent): void;
  tools: TurnTools;
}

export async function runTurn(args: RunTurnArgs): Promise<TurnOutcome> {
  const { deps, auth, signal } = args;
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
    const system = withBrowserGuidance(await buildSystemPrompt(deps, auth, args.query), args.tools.definitions);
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
        { signal, emit: args.emit },
      ),
      maxSteps: deps.config.maxToolSteps,
      signal,
      onProviderError: (info) =>
        deps.logger.warn({ model: info.model, status: info.status, name: info.name }, 'chat provider error'),
      onEvent: (event: ToolLoopEvent) => {
        if (event.type === 'start') {
          model = event.model;
          if (!started) {
            args.emit(event);
            started = true;
          }
        } else if (event.type === 'delta') {
          content += event.text;
          const previous = parts.at(-1);
          if (previous?.type === 'text') previous.text += event.text;
          else parts.push({ type: 'text', text: event.text });
          args.emit(event);
          const nowMs = deps.clock.now().getTime();
          if (nowMs - lastWriteMs >= PROGRESS_WRITE_INTERVAL_MS) {
            lastWriteMs = nowMs;
            const snapshot = content;
            progress = progress.then(() => writeProgress(deps, auth, args.assistantId, snapshot));
          }
        } else if (event.type === 'tool-call') {
          parts.push(event);
          args.emit(event);
        } else if (event.type === 'tool-result') {
          const part: ToolResultPart = {
            type: 'tool-result',
            id: event.id,
            name: event.name,
            output: event.output,
            isError: event.isError,
            ...thumbnailFields(event.images),
          };
          parts.push(part);
          args.emit({ ...part, output: clientToolOutput(event.output) });
        } else if (event.type === 'error') {
          error = event.message;
          args.emit(event);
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
      args.emit({ type: 'delta', text: note });
    }
    if (status === 'complete' && model !== null) args.emit({ type: 'finish', model, usage: result.usage });
  } catch {
    status = 'error';
    error = GENERIC_TURN_ERROR;
    deps.logger.error({ threadId: args.threadId, userId: auth.userId }, 'chat turn failed');
    args.emit({ type: 'error', message: GENERIC_TURN_ERROR });
  }
  try {
    await progress;
    await finalizeTurn(deps, auth, args, { content, model, usage, status, error, parts });
  } catch {
    deps.logger.error({ threadId: args.threadId, userId: auth.userId }, 'chat turn finalize failed');
  }
  return { content, model, usage, status, error, parts };
}
