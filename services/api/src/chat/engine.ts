import {
  type ChatMessage,
  type ModelRef,
  type ProviderConfig,
  type ProviderErrorInfo,
  runToolLoop,
  type TokenUsage,
  type ToolImage,
  type ToolLoopEvent,
  type ToolLoopResult,
  type ToolLoopStopReason,
} from '@hector/agent-core';
import { eq, messages, type Tx, threads, withUser } from '@hector/db';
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

export function usableChain(chain: ModelRef[], configs: Map<string, { models: string[] }>): ModelRef[] {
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
  steps?: number;
  spent?: TokenUsage;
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
    const threadRows = await lockThread(tx, args.threadId);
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
    const thread = threadRows[0];
    const patch: { updatedAt: Date; title?: string } = { updatedAt: deps.clock.now() };
    if (args.setTitle !== null && thread !== undefined && thread.title === NEW_THREAD_TITLE) {
      patch.title = args.setTitle;
    }
    await tx.update(threads).set(patch).where(eq(threads.id, args.threadId));
  });
}

// Turn writes lock the thread before its messages, the same order a thread DELETE cascades in, so the two can't deadlock.
export function lockThread(tx: Tx, threadId: string) {
  return tx.select({ title: threads.title }).from(threads).where(eq(threads.id, threadId)).for('no key update');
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
  systemSuffix?: string;
  maxSteps?: number;
  wrapUp?: WrapUp;
}

export interface WrapUp {
  prompt: string;
  signalAfter(stopReason: ToolLoopStopReason): AbortSignal | null;
}

const WRAP_UP_TOOLS_OFF = { output: { error: 'Tools are off for the write-up' }, isError: true };

function toolMessageCount(messages: ChatMessage[]): number {
  return messages.filter((message) => message.role === 'tool').length;
}

function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens === null && b.inputTokens === null ? null : (a.inputTokens ?? 0) + (b.inputTokens ?? 0),
    outputTokens:
      a.outputTokens === null && b.outputTokens === null ? null : (a.outputTokens ?? 0) + (b.outputTokens ?? 0),
  };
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
  let steps: number | undefined;
  let spent: TokenUsage | undefined;
  const maxSteps = args.maxSteps ?? deps.config.maxToolSteps;
  try {
    const recalled = withBrowserGuidance(await buildSystemPrompt(deps, auth, args.query), args.tools.definitions);
    const system = args.systemSuffix === undefined ? recalled : `${recalled}\n\n${args.systemSuffix}`;
    const loop = {
      chain: args.chain,
      providers: modelConfigs(deps, args.providers),
      system,
      tools: args.tools.definitions.map((tool) => tool.spec),
      onProviderError: (info: ProviderErrorInfo) =>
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
    };
    const worked = await runToolLoop({
      ...loop,
      messages: args.history,
      executeTool: createToolExecutor(
        deps,
        auth,
        { ...args.tools, threadId: args.threadId, messageId: args.assistantId },
        { signal, emit: args.emit },
      ),
      maxSteps,
      signal,
    });
    steps = toolMessageCount(worked.messages) - toolMessageCount(args.history);
    spent = worked.usage;
    const wrapSignal = args.wrapUp?.signalAfter(worked.stopReason) ?? null;
    let result: ToolLoopResult = worked;
    if (args.wrapUp !== undefined && wrapSignal !== null) {
      if (content !== '' && !content.endsWith('\n')) {
        content += '\n\n';
        parts.push({ type: 'text', text: '\n\n' });
      }
      const wrapped = await runToolLoop({
        ...loop,
        messages: [...worked.messages, { role: 'user', content: args.wrapUp.prompt, attachments: [] }],
        toolChoice: 'none',
        executeTool: async () => WRAP_UP_TOOLS_OFF,
        maxSteps: 1,
        signal: wrapSignal,
      });
      spent = addUsage(worked.usage, wrapped.usage);
      result = {
        ...wrapped,
        finalModel: wrapped.finalModel ?? worked.finalModel,
        usage: spent,
        stopReason: wrapped.stopReason === 'max-steps' ? 'stop' : wrapped.stopReason,
      };
    }
    model = result.finalModel;
    usage = result.stopReason === 'stop' || result.stopReason === 'max-steps' ? result.usage : null;
    status = result.stopReason === 'error' ? 'error' : result.stopReason === 'aborted' ? 'cancelled' : 'complete';
    if (result.stopReason === 'max-steps') {
      const note = `Stopped after ${maxSteps} tool steps. Say "continue" to keep going.`;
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
  return { content, model, usage, status, error, parts, steps, spent };
}
