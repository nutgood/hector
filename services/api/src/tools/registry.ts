import type { ToolCallRequest, ToolResult, ToolSpec } from '@hector/agent-core';
import { HttpError } from '@hector/core';
import type { Deps } from '../deps';
import type { AuthContext } from '../http/env';

export interface ToolDefinition {
  spec: ToolSpec;
  tier: 1 | 2;
  execute(ctx: { deps: Deps; auth: AuthContext }, input: unknown): Promise<ToolResult>;
}

export async function executeTool(
  definitions: ToolDefinition[],
  ctx: { deps: Deps; auth: AuthContext },
  call: ToolCallRequest,
): Promise<ToolResult> {
  const definition = definitions.find((item) => item.spec.name === call.name);
  if (definition === undefined) return { output: { error: 'Unknown tool' }, isError: true };
  const parsed = definition.spec.inputSchema.safeParse(call.input);
  if (!parsed.success) return { output: { error: 'Invalid tool input' }, isError: true };
  try {
    return await definition.execute(ctx, parsed.data);
  } catch (error) {
    return {
      output: { error: error instanceof HttpError && error.status === 404 ? 'not_found' : 'Tool execution failed' },
      isError: true,
    };
  }
}
