import { BrowserMcpServer, type RunnerMcpServer } from '@hector/protocol';
import type { ToolDefinition } from '../tools/registry';
import { callRunner, isToolResult, type UsableRunner } from '../tools/runner-access';
import { MCP_TOOL_TIER, type McpToolContext, mcpToolResult, mcpToolSpec } from './convert';

export function runnerMcpTools(
  runner: UsableRunner,
  servers: RunnerMcpServer[],
  context: McpToolContext,
): ToolDefinition[] {
  const owner = { id: runner.id, name: runner.name, kind: runner.kind };
  return servers
    .filter(({ server }) => server !== BrowserMcpServer.value)
    .flatMap(({ server, tools }) =>
      tools.map(
        (tool): ToolDefinition => ({
          spec: mcpToolSpec(context.namer.assign(server, tool.name), server, tool),
          tier: MCP_TOOL_TIER,
          taints: !context.trusted.has(server),
          runner: owner,
          async execute(ctx, input) {
            const result = await callRunner(ctx, runner, { type: 'mcp.call', server, tool: tool.name, input });
            if (isToolResult(result)) return result;
            if (!result.ok)
              return { output: { error: result.error.code, message: result.error.message }, isError: true };
            return mcpToolResult(result.value);
          },
        }),
      ),
    );
}
