import type { ToolCallRequest, ToolResult, ToolSpec } from '@hector/agent-core';
import { HttpError } from '@hector/core';
import type { ApprovalRunner, StreamEvent, ToolPolicy } from '@hector/protocol';
import type { Deps } from '../deps';
import type { AuthContext } from '../http/env';
import { requestApproval } from './approvals';
import { decide, type Tier } from './policy';

export interface ToolContext {
  deps: Deps;
  auth: AuthContext;
  callId: string;
  signal: AbortSignal;
  emit(event: StreamEvent): void;
}

export interface ToolDefinition {
  spec: ToolSpec;
  tier: Tier;
  taints: boolean;
  runner?: ApprovalRunner;
  execute(ctx: ToolContext, input: unknown): Promise<ToolResult>;
}

export interface TurnToolSetup {
  definitions: ToolDefinition[];
  bypassApprovals: boolean;
  toolPolicy: ToolPolicy;
  threadId: string;
  messageId: string;
}

export function toolError(error: string): ToolResult {
  return { output: { error }, isError: true };
}

export function createToolExecutor(
  deps: Deps,
  auth: AuthContext,
  turn: TurnToolSetup,
  io: { signal: AbortSignal; emit(event: StreamEvent): void },
): (call: ToolCallRequest) => Promise<ToolResult> {
  let tainted = false;
  return async (call) => {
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
    if (decision === 'ask') {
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
    if (definition.taints) tainted = true;
    try {
      return await definition.execute({ deps, auth, callId: call.id, ...io }, parsed.data);
    } catch (error) {
      return toolError(error instanceof HttpError && error.status === 404 ? 'not_found' : 'Tool execution failed');
    }
  };
}
