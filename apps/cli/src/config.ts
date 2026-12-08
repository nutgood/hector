import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const DEFAULT_CAPABILITIES = ['shell', 'fs'];
export const SANDBOX_WORKSPACE = '/workspace';

export const RunnerConfig = z.object({
  server: z.string().min(1),
  runnerId: z.uuid(),
  token: z.string().min(1),
  allowedDirs: z.array(z.string()).optional(),
  capabilities: z.array(z.string()),
  models: z.array(z.strictObject({ id: z.string(), baseUrl: z.string() })).default([]),
  modelsApiKey: z.string().min(1).optional(),
  mcp: z.record(z.string(), z.unknown()).default({}),
  env: z.array(z.string()).default([]),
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

export async function writeConfig(path: string, config: RunnerConfig): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
}

export const MODELS_CAPABILITY = 'models';

export function effectiveCapabilities(config: Pick<RunnerConfig, 'capabilities' | 'models'>): string[] {
  const base = config.capabilities.filter((capability) => capability !== MODELS_CAPABILITY);
  return config.models.length > 0 ? [...base, MODELS_CAPABILITY] : base;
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
