import { withUser } from '@hector/db';
import {
  describeManifest,
  IntegrationFiles,
  IntegrationManifest,
  IntegrationName,
  IntegrationSource,
  IntegrationSourceKind,
  IntegrationVersionString,
} from '@hector/protocol';
import { z } from 'zod';
import { callIntegrationTool, launchFor } from '../integrations/call';
import {
  applyInstall,
  auditPublish,
  installedFor,
  installNameTaken,
  installPayload,
  postUpdateNotice,
  resolveTarget,
  stopIntegrationPod,
} from '../integrations/install';
import {
  ensureOwnIntegration,
  findOwnIntegration,
  insertVersion,
  listInstalls,
  listVersions,
  listVisibleIntegrations,
  setPublished,
} from '../integrations/store';
import { requestApproval } from './approvals';
import { type ToolContext, type ToolDefinition, toolError } from './registry';

export const INTEGRATION_INSTALL_TOOL = 'integration_install';
const SEARCH_LIMIT = 50;

const searchInput = z.object({ query: z.string().max(200).default('') });
const writeInput = z.object({ name: IntegrationName, manifest: IntegrationManifest, files: IntegrationFiles });
const testInput = z.object({
  name: IntegrationName,
  version: IntegrationVersionString.optional(),
  source: IntegrationSourceKind.optional(),
  tool: z.string().min(1).max(64),
  input: z.record(z.string(), z.unknown()).default({}),
});
const installInput = z.object({
  name: IntegrationName,
  version: IntegrationVersionString.optional(),
  source: IntegrationSourceKind.optional(),
});
const publishInput = z.object({ name: IntegrationName });

interface SearchHit {
  name: string;
  source: IntegrationSourceKind;
  ownerName: string | null;
  version: string;
  description: string;
  tools: { name: string; tier: number }[];
  installed: string | null;
}

function matches(query: string, hit: SearchHit): boolean {
  const needle = query.trim().toLowerCase();
  return needle === '' || `${hit.name} ${hit.description}`.toLowerCase().includes(needle);
}

async function search(ctx: ToolContext, query: string): Promise<SearchHit[]> {
  const { userId } = ctx.auth;
  const hits = await withUser(ctx.deps.db.app, ctx.auth, async (tx) => {
    const installs = new Map((await listInstalls(tx, userId)).map((row) => [row.integration.id, row.version.version]));
    const found: SearchHit[] = [];
    for (const integration of await listVisibleIntegrations(tx)) {
      const latest = (await listVersions(tx, integration.id))[0];
      if (latest === undefined) continue;
      found.push({
        name: integration.name,
        source: integration.ownerId === userId ? 'own' : 'household',
        ownerName: integration.ownerName,
        version: latest.version,
        description: latest.manifest.description,
        tools: latest.manifest.tools.map(({ name, tier }) => ({ name, tier })),
        installed: installs.get(integration.id) ?? null,
      });
    }
    return found;
  });
  const own = new Set(hits.filter((hit) => hit.source === 'own').map((hit) => hit.name));
  for (const { manifest } of ctx.deps.catalog ?? []) {
    if (own.has(manifest.name)) continue;
    hits.push({
      name: manifest.name,
      source: 'catalog',
      ownerName: null,
      version: manifest.version,
      description: manifest.description,
      tools: manifest.tools.map(({ name, tier }) => ({ name, tier })),
      installed: null,
    });
  }
  return hits.filter((hit) => matches(query, hit)).slice(0, SEARCH_LIMIT);
}

const searchTool: ToolDefinition = {
  spec: {
    name: 'integration_search',
    description:
      'Search integrations: your own, those published by your household and the bundled catalog. ' +
      'An empty query lists everything. A name resolves to your own, then the catalog, then the household; ' +
      'pass source to the other integration tools to pick another one.',
    inputSchema: searchInput,
  },
  tier: 1,
  taints: false,
  async execute(ctx, input) {
    const { query } = searchInput.parse(input);
    return { output: { integrations: await search(ctx, query) }, isError: false };
  },
};

const writeTool: ToolDefinition = {
  spec: {
    name: 'integration_write',
    description:
      'Save a new draft version of one of your integrations: an MCP server over stdio run with Bun. manifest is ' +
      'hector.json (name, semver version, description, author, tools with tiers 1-4, allowedHosts, secrets, ' +
      'runtime { command: "bun", entry }, runsOn: "sandbox"); files maps relative paths to text (at most 512 KiB). ' +
      'The server reaches the network only through the egress proxy: POST $HECTOR_EGRESS_URL/fetch with ' +
      '"Authorization: Bearer $HECTOR_EGRESS_TOKEN" and a JSON body { url, method, headers, body }, using ' +
      '{{secret:<name>}} or {{secret:<name>.<field>}} placeholders for credentials. This does not install anything.',
    inputSchema: writeInput,
  },
  tier: 2,
  taints: false,
  async execute(ctx, input) {
    const { name, manifest, files } = writeInput.parse(input);
    if (manifest.name !== name) return toolError('manifest_name_mismatch');
    const source = IntegrationSource.safeParse({ manifest, files });
    if (!source.success) return toolError(source.error.issues[0]?.message ?? 'invalid_integration');
    const version = await withUser(ctx.deps.db.app, ctx.auth, async (tx) => {
      const now = ctx.deps.clock.now();
      const integration = await ensureOwnIntegration(tx, ctx.auth.userId, name, now);
      return insertVersion(tx, { integrationId: integration.id, manifest, files, createdBy: 'agent', now });
    });
    if (version === 'version_exists') return toolError('version_exists: bump the manifest version');
    return {
      output: { name, version: version.version, versionId: version.id, summary: describeManifest(manifest) },
      isError: false,
    };
  },
};

const testTool: ToolDefinition = {
  spec: {
    name: 'integration_test',
    description:
      'Run one tool of an integration version (default: the latest) on its sandbox and return the result. ' +
      'It uses your secrets through the egress proxy, so it talks to the real service.',
    inputSchema: testInput,
  },
  tier: 2,
  taints: true,
  async execute(ctx, input) {
    const { name, version, source, tool, input: toolInput } = testInput.parse(input);
    const target = await resolveTarget(ctx.deps, ctx.auth, name, { version }, source);
    if (target === null) return toolError('not_found');
    if (!target.version.manifest.tools.some((item) => item.name === tool)) return toolError('tool_not_in_manifest');
    try {
      return await callIntegrationTool(ctx, launchFor(ctx.auth.userId, target), tool, toolInput);
    } finally {
      const installed = await installedFor(ctx.deps, ctx.auth, target.integration.id);
      if (installed?.version.id !== target.version.id || !installed.enabled) {
        await stopIntegrationPod(ctx.deps, ctx.auth, target.integration);
      }
    }
  },
};

const installTool: ToolDefinition = {
  spec: {
    name: INTEGRATION_INSTALL_TOOL,
    description:
      'Install an integration version (default: the latest) so its tools become available as <integration>__<tool>. ' +
      'The user always approves an install; an update that adds no permissions installs without asking. ' +
      'Installing an older version rolls back.',
    inputSchema: installInput,
  },
  tier: 4,
  taints: false,
  approvesItself: true,
  async execute(ctx, input) {
    const { name, version, source } = installInput.parse(input);
    const target = await resolveTarget(ctx.deps, ctx.auth, name, { version }, source);
    if (target === null) return toolError('not_found');
    if (await installNameTaken(ctx.deps, ctx.auth, target)) {
      return toolError('name_conflict: another integration with this name is installed; uninstall it first');
    }
    const installed = await installedFor(ctx.deps, ctx.auth, target.integration.id);
    const done = { output: { installed: name, version: target.version.version }, isError: false };
    if (installed?.version.id === target.version.id) return done;
    const payload = installPayload(target, installed);
    // a code-only update skips the card, except in a tainted turn where the taint guard still asks for tier 4,
    // and except for a disabled install, which only the user may turn back on
    if (installed?.enabled === true && !payload.addsPermissions && !ctx.tainted) {
      await applyInstall(ctx.deps, ctx.auth, target, { enable: false });
      await postUpdateNotice(ctx.deps, ctx.auth, target);
      return done;
    }
    const outcome = await requestApproval(
      ctx.deps,
      ctx.auth,
      {
        threadId: ctx.threadId,
        messageId: ctx.messageId,
        kind: 'install',
        reason: `${name} ${target.version.version}`,
        tool: INTEGRATION_INSTALL_TOOL,
        input: { name, version: target.version.version },
        payload,
        tier: 4,
        tainted: ctx.tainted,
        runner: null,
      },
      ctx,
    );
    if (outcome === 'cancelled') return toolError('cancelled');
    if (outcome !== 'approved') return toolError('denied');
    const now = await installedFor(ctx.deps, ctx.auth, target.integration.id);
    return now?.version.id === target.version.id ? done : toolError('install_failed');
  },
};

const publishTool: ToolDefinition = {
  spec: {
    name: 'integration_publish',
    description: 'Publish one of your integrations to your household so members can install it with their own secrets.',
    inputSchema: publishInput,
  },
  tier: 3,
  taints: false,
  async execute(ctx, input) {
    const { name } = publishInput.parse(input);
    const published = await withUser(ctx.deps.db.app, ctx.auth, async (tx) => {
      const integration = await findOwnIntegration(tx, ctx.auth.userId, name);
      return integration !== null && (await setPublished(tx, ctx.auth.userId, integration.id, true));
    });
    if (!published) return toolError('not_found');
    await auditPublish(ctx.deps, ctx.auth, name, true);
    return { output: { published: name }, isError: false };
  },
};

export const integrationTools: ToolDefinition[] = [searchTool, writeTool, testTool, installTool, publishTool];
