import { withUser } from '@hector/db';
import { integrationToolName, type ManifestTool } from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { callIntegrationTool, launchFor } from '../integrations/call';
import { currentInstall, findVersion, type InstallRow, listInstalls, reportedToolSchemas } from '../integrations/store';
import { mcpToolSpec } from '../mcp/convert';
import { asTier } from './policy';
import { type ToolDefinition, toolError } from './registry';

function installedTool(install: InstallRow, tool: ManifestTool, inputSchema: unknown): ToolDefinition {
  const name = integrationToolName(install.integration.name, tool.name);
  return {
    spec: mcpToolSpec(name, install.integration.name, { name: tool.name, description: tool.description, inputSchema }),
    tier: asTier(tool.tier),
    taints: true,
    async execute(ctx, input) {
      const version = await withUser(ctx.deps.db.app, ctx.auth, async (tx) => {
        const current = await currentInstall(tx, ctx.auth.userId, install.integration.id);
        if (current === null || !current.enabled) return null;
        return findVersion(tx, install.integration.id, { id: current.version.id });
      });
      if (version === null) return toolError('not_installed');
      const current = version.manifest.tools.find((listed) => listed.name === tool.name);
      if (current === undefined) return toolError('tool_not_in_manifest');
      if (current.tier > tool.tier) return toolError('tool_changed');
      const launch = launchFor(ctx.auth.userId, { integration: install.integration, version });
      return callIntegrationTool(ctx, launch, tool.name, input);
    },
  };
}

export async function loadInstalledTools(deps: Deps, auth: UserContext): Promise<ToolDefinition[]> {
  const { installs, schemas } = await withUser(deps.db.app, auth, async (tx) => ({
    installs: await listInstalls(tx, auth.userId),
    schemas: await reportedToolSchemas(tx, auth.userId),
  }));
  const seen = new Set<string>();
  const tools: ToolDefinition[] = [];
  for (const install of installs) {
    if (!install.enabled) continue;
    const reported = schemas.get(install.integration.id);
    for (const tool of install.version.manifest.tools) {
      const definition = installedTool(install, tool, reported?.get(tool.name));
      if (seen.has(definition.spec.name)) continue;
      seen.add(definition.spec.name);
      tools.push(definition);
    }
  }
  return tools;
}
