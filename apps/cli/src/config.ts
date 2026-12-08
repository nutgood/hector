import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { BrowserCapability, BrowserMcpServer } from '@hector/protocol';
import { z } from 'zod';

export const DEFAULT_CAPABILITIES = ['shell', 'fs'];
export const SANDBOX_WORKSPACE = '/workspace';

export const McpServerConfig = z.strictObject({
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().min(1).optional(),
});
export type McpServerConfig = z.infer<typeof McpServerConfig>;

export const MCP_SERVER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/;

export const BrowserConfig = z.strictObject({
  enabled: z.boolean(),
  executable: z.string().min(1).optional(),
  headless: z.boolean().optional(),
  trustedOrigins: z.array(z.url()).optional(),
});
export type BrowserConfig = z.infer<typeof BrowserConfig>;

const McpServerName = z
  .string()
  .regex(MCP_SERVER_NAME)
  .refine((name) => name !== BrowserMcpServer.value, { message: `${BrowserMcpServer.value} is reserved` });

export const RunnerConfig = z.object({
  server: z.string().min(1),
  runnerId: z.uuid(),
  token: z.string().min(1),
  allowedDirs: z.array(z.string()).optional(),
  capabilities: z.array(z.string()),
  models: z.array(z.strictObject({ id: z.string(), baseUrl: z.string() })).default([]),
  modelsApiKey: z.string().min(1).optional(),
  mcp: z.record(McpServerName, McpServerConfig).default({}),
  env: z.array(z.string()).default([]),
  browser: BrowserConfig.optional(),
});
export type RunnerConfig = z.infer<typeof RunnerConfig>;

export interface ResolvedConfig extends Omit<RunnerConfig, 'allowedDirs'> {
  allowedDirs: string[];
}

export function defaultConfigPath(home = homedir()): string {
  return join(home, '.config', 'hector', 'runner.json');
}

export function defaultWorkspace(home = homedir()): string {
  return join(home, 'hector-workspace');
}

export async function writeConfigJson(path: string, json: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
}

export function writeConfig(path: string, config: RunnerConfig): Promise<void> {
  return writeConfigJson(path, config);
}

export const MODELS_CAPABILITY = 'models';
export const MCP_CAPABILITY = 'mcp';

export function effectiveCapabilities(
  config: Pick<RunnerConfig, 'capabilities' | 'models'> & {
    mcp?: RunnerConfig['mcp'];
    browser?: RunnerConfig['browser'];
  },
): string[] {
  const derived = [MODELS_CAPABILITY, MCP_CAPABILITY, BrowserCapability.value];
  const base = config.capabilities.filter((capability) => !derived.includes(capability));
  if (config.models.length > 0) base.push(MODELS_CAPABILITY);
  if (Object.keys(config.mcp ?? {}).length > 0) base.push(MCP_CAPABILITY);
  if (config.browser?.enabled === true) base.push(BrowserCapability.value);
  return base;
}

export async function loadConfigFile(path: string): Promise<RunnerConfig> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    throw new Error(`cannot read ${path}; run \`hector pair <server>\` first`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
  const parsed = RunnerConfig.safeParse(json);
  if (!parsed.success)
    throw new Error(`${path} is invalid: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  return parsed.data;
}

export async function readConfig(path: string, opts: { sandbox: boolean; home?: string }): Promise<ResolvedConfig> {
  const config = await loadConfigFile(path);
  const fallback = opts.sandbox ? SANDBOX_WORKSPACE : defaultWorkspace(opts.home);
  return { ...config, allowedDirs: config.allowedDirs ?? [fallback] };
}

export function brokerUrl(server: string): string {
  const url = new URL(normalizeServer(server));
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
  url.pathname = `${url.pathname.replace(/\/$/, '')}/runner/ws`;
  return url.toString();
}

export function normalizeServer(server: string): string {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(server) ? server : `https://${server}`;
  return withScheme.replace(/\/+$/, '');
}
