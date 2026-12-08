import type { RunnerMcpServer } from '@hector/protocol';
import { BrokerError } from '../runners/broker-client';
import { type ToolDefinition, toolError } from '../tools/registry';
import type { UsableRunner } from '../tools/runner';
import { MCP_TOOL_TIER, type McpToolContext, mcpToolResult, mcpToolSpec } from './convert';

export function runnerMcpTools(
  runner: UsableRunner,
  servers: RunnerMcpServer[],
  context: McpToolContext,
): ToolDefinition[] {
  const owner = { id: runner.id, name: runner.name, kind: runner.kind };
  return servers.flatMap(({ server, tools }) =>
    tools.map(
      (tool): ToolDefinition => ({
        spec: mcpToolSpec(context.namer.assign(server, tool.name), server, tool),
        tier: MCP_TOOL_TIER,
        taints: !context.trusted.has(server),
        runner: owner,
        async execute(ctx, input) {
          try {
            const result = await ctx.deps.broker.rpc(
              runner.id,
              { type: 'mcp.call', server, tool: tool.name, input },
              { signal: ctx.signal },
            );
            if (!result.ok)
              return { output: { error: result.error.code, message: result.error.message }, isError: true };
            return mcpToolResult(result.value);
          } catch (error) {
            if (error instanceof BrokerError) return toolError(error.code);
            throw error;
          }
        },
      }),
    ),
  );
}
