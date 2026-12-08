import { z } from 'zod';
import { list, Timestamp, ToolTier } from './common';
import { AllowedHosts, IntegrationName, OAuthProvider, SecretField, SecretKind, SecretName } from './vault';

export const ManifestFileName = z.literal('hector.json');
const MANIFEST_FILE = ManifestFileName.value;
const MAX_INTEGRATION_FILES_BYTES = 512 * 1024;
const MAX_INTEGRATION_FILES = 100;
const MAX_TOOL_NAME_LENGTH = 64;

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const FILE_SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

export const IntegrationVersionString = z.string().max(64).regex(SEMVER, { error: 'must be a semver version' });

function semverParts(version: string): { core: number[]; pre: string | null } {
  const [core = '', pre] = version.split(/-(.*)/s);
  return { core: core.split('.').map(Number), pre: pre ?? null };
}

export function compareVersions(a: string, b: string): number {
  const left = semverParts(a);
  const right = semverParts(b);
  for (let index = 0; index < 3; index += 1) {
    const diff = (left.core[index] ?? 0) - (right.core[index] ?? 0);
    if (diff !== 0) return diff;
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;
  return left.pre < right.pre ? -1 : 1;
}

export function isIntegrationFilePath(path: string): boolean {
  if (path.length === 0 || path.length > 200) return false;
  return path.split('/').every((segment) => FILE_SEGMENT.test(segment));
}

export const IntegrationFilePath = z
  .string()
  .refine(isIntegrationFilePath, { error: 'must be a relative path without . or .. segments' });

export const IntegrationToolName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/);

export const ManifestTool = z.strictObject({
  name: IntegrationToolName,
  tier: ToolTier,
  description: z.string().trim().min(1).max(1000),
});
export type ManifestTool = z.infer<typeof ManifestTool>;

export const ManifestSecret = z
  .strictObject({
    name: SecretName,
    kind: SecretKind,
    purpose: z.string().trim().min(1).max(200),
    fields: z.array(SecretField).min(1).max(20).optional(),
    oauth: OAuthProvider.optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.kind === 'fields') !== (value.fields !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['fields'], message: 'fields is required for kind fields only' });
    }
    if ((value.kind === 'oauth') !== (value.oauth !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['oauth'], message: 'oauth is required for kind oauth only' });
    }
  });
export type ManifestSecret = z.infer<typeof ManifestSecret>;

function duplicates(values: string[]): boolean {
  return new Set(values).size !== values.length;
}

export const IntegrationManifest = z
  .strictObject({
    name: IntegrationName,
    version: IntegrationVersionString,
    description: z.string().trim().min(1).max(500),
    author: z.enum(['user', 'agent']),
    tools: z.array(ManifestTool).min(1).max(50),
    allowedHosts: AllowedHosts,
    secrets: z.array(ManifestSecret).max(10).default([]),
    runtime: z.strictObject({
      command: z.literal('bun'),
      entry: IntegrationFilePath.refine((path) => /\.(?:ts|js|mjs)$/.test(path), {
        error: 'must be a .ts, .js or .mjs file',
      }),
    }),
    runsOn: z.literal('sandbox'),
  })
  .superRefine((manifest, ctx) => {
    if (duplicates(manifest.tools.map((tool) => tool.name))) {
      ctx.addIssue({ code: 'custom', path: ['tools'], message: 'tool names must be unique' });
    }
    if (duplicates(manifest.secrets.map((secret) => secret.name))) {
      ctx.addIssue({ code: 'custom', path: ['secrets'], message: 'secret names must be unique' });
    }
    for (const [index, tool] of manifest.tools.entries()) {
      if (integrationToolName(manifest.name, tool.name).length > MAX_TOOL_NAME_LENGTH) {
        ctx.addIssue({
          code: 'custom',
          path: ['tools', index, 'name'],
          message: `integration and tool names together must fit in ${MAX_TOOL_NAME_LENGTH} characters`,
        });
      }
    }
  });
export type IntegrationManifest = z.infer<typeof IntegrationManifest>;

export const IntegrationFiles = z.record(IntegrationFilePath, z.string()).superRefine((files, ctx) => {
  const paths = Object.keys(files);
  if (paths.length === 0 || paths.length > MAX_INTEGRATION_FILES) {
    ctx.addIssue({ code: 'custom', message: `provide between 1 and ${MAX_INTEGRATION_FILES} files` });
  }
  if (paths.includes(MANIFEST_FILE)) {
    ctx.addIssue({ code: 'custom', path: [MANIFEST_FILE], message: 'pass the manifest separately' });
  }
  if (integrationFilesBytes(files) > MAX_INTEGRATION_FILES_BYTES) {
    ctx.addIssue({ code: 'custom', message: 'files must total at most 512 KiB' });
  }
});
export type IntegrationFiles = z.infer<typeof IntegrationFiles>;

export function integrationFilesBytes(files: Record<string, string>): number {
  const encoder = new TextEncoder();
  return Object.entries(files).reduce(
    (total, [path, content]) => total + encoder.encode(path).length + encoder.encode(content).length,
    0,
  );
}

export const IntegrationSource = z
  .object({ manifest: IntegrationManifest, files: IntegrationFiles })
  .superRefine(({ manifest, files }, ctx) => {
    if (files[manifest.runtime.entry] === undefined) {
      ctx.addIssue({ code: 'custom', path: ['files'], message: `the entry ${manifest.runtime.entry} is missing` });
    }
  });
export type IntegrationSource = z.infer<typeof IntegrationSource>;

export function integrationToolName(integration: string, tool: string): string {
  return `${integration}__${tool}`;
}

export const IntegrationPermissions = z.object({
  tools: z.array(z.object({ name: z.string(), tier: ToolTier })),
  allowedHosts: z.array(z.string()),
  secrets: z.array(z.object({ name: z.string(), kind: SecretKind })),
});
export type IntegrationPermissions = z.infer<typeof IntegrationPermissions>;

export function permissionsOf(manifest: IntegrationManifest): IntegrationPermissions {
  return {
    tools: manifest.tools.map(({ name, tier }) => ({ name, tier })),
    allowedHosts: [...manifest.allowedHosts],
    secrets: manifest.secrets.map(({ name, kind }) => ({ name, kind })),
  };
}

export function addsPermissions(installed: IntegrationPermissions | null, next: IntegrationPermissions): boolean {
  if (installed === null) return true;
  const tiers = new Map(installed.tools.map((tool) => [tool.name, tool.tier]));
  const hosts = new Set(installed.allowedHosts);
  const secrets = new Map(installed.secrets.map((secret) => [secret.name, secret.kind]));
  return (
    next.tools.some((tool) => tool.tier > (tiers.get(tool.name) ?? 0)) ||
    next.allowedHosts.some((host) => !hosts.has(host)) ||
    next.secrets.some((secret) => secrets.get(secret.name) !== secret.kind)
  );
}

const TIER_LABELS: Record<number, string> = {
  1: 'reads only',
  2: 'writes within its own scope',
  3: 'acts on outside services',
  4: 'uses credentials or a shell',
};

const SECRET_KIND_LABELS: Record<SecretKind, string> = {
  password: 'password',
  api_key: 'API key',
  fields: 'credentials',
  oauth: 'account connection',
};

export function describeManifest(manifest: IntegrationManifest): string {
  const tools = manifest.tools.map(
    (tool) => `- ${tool.name}: ${TIER_LABELS[tool.tier] ?? 'unknown'} (tier ${tool.tier}). ${tool.description}`,
  );
  const secrets =
    manifest.secrets.length === 0
      ? ['Uses none of your secrets.']
      : [
          'Uses your secrets:',
          ...manifest.secrets.map(
            (secret) => `- ${secret.name} (${SECRET_KIND_LABELS[secret.kind]}): ${secret.purpose}`,
          ),
        ];
  return [
    `${manifest.name} ${manifest.version}: ${manifest.description}`,
    'Tools:',
    ...tools,
    `Sends requests only to: ${manifest.allowedHosts.join(', ')}.`,
    ...secrets,
  ].join('\n');
}

export const IntegrationToolInfo = z.object({ name: z.string(), tier: ToolTier, description: z.string() });
export type IntegrationToolInfo = z.infer<typeof IntegrationToolInfo>;

export const IntegrationSecretInfo = z.object({ name: z.string(), kind: SecretKind, purpose: z.string() });
export type IntegrationSecretInfo = z.infer<typeof IntegrationSecretInfo>;

export function toolsOf(manifest: IntegrationManifest): IntegrationToolInfo[] {
  return manifest.tools.map(({ name, tier, description }) => ({ name, tier, description }));
}

export function secretsOf(manifest: IntegrationManifest): IntegrationSecretInfo[] {
  return manifest.secrets.map(({ name, kind, purpose }) => ({ name, kind, purpose }));
}

export const IntegrationSourceKind = z.enum(['own', 'household', 'catalog']);
export type IntegrationSourceKind = z.infer<typeof IntegrationSourceKind>;

export const IntegrationInstallPayload = z.strictObject({
  integrationId: z.uuid(),
  versionId: z.uuid(),
  name: IntegrationName,
  version: IntegrationVersionString,
  description: z.string(),
  summary: z.string(),
  tools: z.array(IntegrationToolInfo),
  secrets: z.array(IntegrationSecretInfo),
  permissions: IntegrationPermissions,
  addsPermissions: z.boolean(),
  source: IntegrationSourceKind.optional(),
  ownerName: z.string().nullable().optional(),
});
export type IntegrationInstallPayload = z.infer<typeof IntegrationInstallPayload>;

export const IntegrationAuthor = z.enum(['user', 'agent', 'catalog']);
export type IntegrationAuthor = z.infer<typeof IntegrationAuthor>;

const releaseFields = {
  version: z.string(),
  description: z.string(),
  toolCount: z.number().int().nonnegative(),
  hosts: z.array(z.string()),
  tools: z.array(IntegrationToolInfo),
  secrets: z.array(IntegrationSecretInfo),
};

export const IntegrationRelease = z.object({ versionId: z.uuid().nullable(), ...releaseFields });
export type IntegrationRelease = z.infer<typeof IntegrationRelease>;

export const IntegrationInstallState = z.object({ versionId: z.uuid(), ...releaseFields, enabled: z.boolean() });
export type IntegrationInstallState = z.infer<typeof IntegrationInstallState>;

export function releaseOf(manifest: IntegrationManifest): Omit<IntegrationRelease, 'versionId'> {
  return {
    version: manifest.version,
    description: manifest.description,
    toolCount: manifest.tools.length,
    hosts: [...manifest.allowedHosts],
    tools: toolsOf(manifest),
    secrets: secretsOf(manifest),
  };
}

export const IntegrationListItem = z.object({
  name: IntegrationName,
  source: IntegrationSourceKind,
  author: IntegrationAuthor,
  ownerId: z.uuid().nullable(),
  ownerName: z.string().nullable(),
  published: z.boolean(),
  latest: IntegrationRelease,
  installed: IntegrationInstallState.nullable(),
});
export type IntegrationListItem = z.infer<typeof IntegrationListItem>;

export const IntegrationList = list(IntegrationListItem);
export type IntegrationList = z.infer<typeof IntegrationList>;

export const IntegrationResponse = z.object({ integration: IntegrationListItem });
export type IntegrationResponse = z.infer<typeof IntegrationResponse>;

export const IntegrationVersion = z.object({
  id: z.uuid(),
  version: z.string(),
  createdBy: z.enum(['user', 'agent']),
  createdAt: Timestamp,
  summary: z.string(),
  permissions: IntegrationPermissions,
});
export type IntegrationVersion = z.infer<typeof IntegrationVersion>;

export const IntegrationVersionList = list(IntegrationVersion);
export type IntegrationVersionList = z.infer<typeof IntegrationVersionList>;

export const DiffLine = z.object({ op: z.enum(['same', 'add', 'del']), text: z.string() });
export type DiffLine = z.infer<typeof DiffLine>;

export const IntegrationFileDiff = z.object({
  path: z.string(),
  status: z.enum(['added', 'removed', 'changed']),
  lines: z.array(DiffLine),
});
export type IntegrationFileDiff = z.infer<typeof IntegrationFileDiff>;

export const IntegrationDiff = z.object({
  fromVersionId: z.uuid().nullable(),
  toVersionId: z.uuid(),
  files: z.array(IntegrationFileDiff),
});
export type IntegrationDiff = z.infer<typeof IntegrationDiff>;

export const IntegrationNameParam = z.strictObject({ name: IntegrationName });
export type IntegrationNameParam = z.infer<typeof IntegrationNameParam>;

export const IntegrationVersionParam = z.strictObject({ name: IntegrationName, id: z.uuid() });
export type IntegrationVersionParam = z.infer<typeof IntegrationVersionParam>;

export const IntegrationDiffQuery = z.strictObject({ from: z.uuid().optional() });
export type IntegrationDiffQuery = z.infer<typeof IntegrationDiffQuery>;

export const InstallIntegrationRequest = z.strictObject({ versionId: z.uuid().optional() });
export type InstallIntegrationRequest = z.infer<typeof InstallIntegrationRequest>;

export const UpdateIntegrationRequest = z
  .strictObject({ published: z.boolean().optional(), enabled: z.boolean().optional() })
  .refine((body) => body.published !== undefined || body.enabled !== undefined, { error: 'provide a change' });
export type UpdateIntegrationRequest = z.infer<typeof UpdateIntegrationRequest>;
