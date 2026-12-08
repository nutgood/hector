import type { ToolResult } from '@hector/agent-core';
import { mcpToolResult } from '../mcp/convert';
import { BrokerError } from '../runners/broker-client';
import { INTEGRATION_MCP_SERVER, type IntegrationLaunch } from '../runners/integration-pods';
import { type ToolContext, toolError } from '../tools/registry';
import type { IntegrationTarget } from './install';

export function launchFor(
  userId: string,
  target: Pick<IntegrationTarget, 'integration' | 'version'>,
): IntegrationLaunch {
  return {
    userId,
    integrationId: target.integration.id,
    name: target.integration.name,
    versionId: target.version.id,
    manifest: target.version.manifest,
    files: target.version.files,
  };
}

export async function callIntegrationTool(
  ctx: ToolContext,
  launch: IntegrationLaunch,
  tool: string,
  input: unknown,
): Promise<ToolResult> {
  const pods = ctx.deps.integrationPods;
  if (pods === undefined) return toolError('integrations_unavailable');
  for (let attempt = 0; ; attempt += 1) {
    let runnerId: string;
    try {
      runnerId = await pods.ensure(launch, ctx.signal);
    } catch (error) {
      ctx.deps.logger.warn({ err: error, integration: launch.name }, 'integration pod did not start');
      return toolError('integration_unavailable');
    }
    try {
      const result = await ctx.deps.broker.rpc(
        runnerId,
        { type: 'mcp.call', server: INTEGRATION_MCP_SERVER, tool, input },
        { signal: ctx.signal },
      );
      if (!result.ok) return { output: { error: result.error.code, message: result.error.message }, isError: true };
      return mcpToolResult(result.value);
    } catch (error) {
      // the reaper may stop the pod between ensure and the call; one relaunch covers that race
      if (error instanceof BrokerError && error.code === 'runner_unavailable' && attempt === 0) continue;
      if (error instanceof BrokerError) return toolError(error.code);
      throw error;
    }
  }
}
