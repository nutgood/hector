import type { ToolCallRequest, ToolResult, ToolSpec } from '@hector/agent-core';
import { HttpError } from '@hector/core';
import type { ApprovalRunner, StreamEvent, ToolPolicy } from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import type { Redactor } from '../vault/redact';
import { loadRedactor } from '../vault/store';
import { requestApproval } from './approvals';
import { decide, type Tier } from './policy';

export interface BackgroundTurn {
  itemKind: 'job' | 'heartbeat';
  jobId: string;
  posted: number;
  pursuitId?: string;
}

export interface ToolContext {
  deps: Deps;
  auth: UserContext;
  callId: string;
  threadId: string;
  background: BackgroundTurn | null;
  messageId: string;
  tainted: boolean;
  signal: AbortSignal;
  emit(event: StreamEvent): void;
  secretsChanged(): void;
}

export interface ToolDefinition {
  spec: ToolSpec;
  tier: Tier;
  taints: boolean;
  runner?: ApprovalRunner;
  approvesItself?: boolean;
  execute(ctx: ToolContext, input: unknown): Promise<ToolResult>;
}

export interface TurnToolSetup {
  definitions: ToolDefinition[];
  bypassApprovals: boolean;
  toolPolicy: ToolPolicy;
  threadId: string;
  messageId: string;
  background: BackgroundTurn | null;
  tainted: boolean;
}

export function toolError(error: string): ToolResult {
  return { output: { error }, isError: true };
}

export function createToolExecutor(
  deps: Deps,
  auth: UserContext,
  turn: TurnToolSetup,
  io: { signal: AbortSignal; emit(event: StreamEvent): void },
): (call: ToolCallRequest) => Promise<ToolResult> {
  let tainted = turn.tainted;
  let redactor: Promise<Redactor> | null = null;
  const currentRedactor = (): Promise<Redactor> => {
    redactor ??= loadRedactor(deps, auth.userId);
    return redactor;
  };
  const redactResult = async (result: ToolResult): Promise<ToolResult> => {
    const redact = await currentRedactor();
    return { ...result, output: redact.value(result.output) };
  };
  const run = async (call: ToolCallRequest): Promise<ToolResult> => {
    const definition = turn.definitions.find((item) => item.spec.name === call.name);
    if (definition === undefined) return toolError('Unknown tool');
    const parsed = definition.spec.inputSchema.safeParse(call.input);
    if (!parsed.success) return toolError('Invalid tool input');
    const decision = decide({
      tier: definition.tier,
      runnerKind: definition.runner?.kind ?? 'none',
      bypass: turn.bypassApprovals,
      tainted,
      adminOverride: turn.toolPolicy[call.name] ?? null,
    });
    if (decision === 'deny') return toolError('denied by policy');
    if (decision === 'ask' && definition.approvesItself !== true) {
      const outcome = await requestApproval(
        deps,
        auth,
        {
          threadId: turn.threadId,
          messageId: turn.messageId,
          tool: call.name,
          input: parsed.data,
          tier: definition.tier,
          tainted,
          runner: definition.runner ?? null,
        },
        io,
      );
      if (outcome === 'cancelled') return toolError('cancelled');
      if (outcome !== 'approved') return toolError('denied by user');
    }
    const redact = await currentRedactor();
    const context: ToolContext = {
      deps,
      auth,
      callId: call.id,
      threadId: turn.threadId,
      messageId: turn.messageId,
      background: turn.background,
      tainted,
      signal: io.signal,
      emit: (event) => io.emit(event.type === 'tool-output' ? { ...event, data: redact.text(event.data) } : event),
      secretsChanged: () => {
        redactor = null;
      },
    };
    if (definition.taints) tainted = true;
    try {
      return await definition.execute(context, parsed.data);
    } catch (error) {
      return toolError(error instanceof HttpError && error.status === 404 ? 'not_found' : 'Tool execution failed');
    }
  };
  return async (call) => redactResult(await run(call));
}
