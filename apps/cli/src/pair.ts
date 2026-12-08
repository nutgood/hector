import { mkdir } from 'node:fs/promises';
import { hostname } from 'node:os';
import { RunnerPairPollResponse, RunnerPairStartResponse } from '@hector/protocol';
import { DEFAULT_CAPABILITIES, defaultWorkspace, normalizeServer, type RunnerConfig, writeConfig } from './config';

const PAIRING_WINDOW_MS = 10 * 60_000 + 30_000;

export interface PairOptions {
  server: string;
  configPath: string;
  name?: string;
  capabilities?: string[];
  platform: string;
  home: string;
  pollIntervalMs?: number;
  print(text: string): void;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class PairingFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PairingFailed';
  }
}

export function formatUserCode(code: string): string {
  const bar = '─'.repeat(code.length + 8);
  return ['', `  ┌${bar}┐`, `  │    ${code}    │`, `  └${bar}┘`, ''].join('\n');
}

async function postJson(doFetch: typeof fetch, url: string, body: unknown): Promise<{ status: number; json: unknown }> {
  const res = await doFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export async function pair(opts: PairOptions): Promise<RunnerConfig> {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => Bun.sleep(ms));
  const now = opts.now ?? Date.now;
  const pollIntervalMs = opts.pollIntervalMs ?? 2000;
  const server = normalizeServer(opts.server);
  const capabilities = opts.capabilities ?? DEFAULT_CAPABILITIES;

  const start = await postJson(doFetch, `${server}/api/v1/runners/pair/start`, {
    name: (opts.name ?? hostname()).trim().slice(0, 80) || 'runner',
    platform: opts.platform,
    capabilities,
  }).catch(() => {
    throw new PairingFailed(`cannot reach ${server}`);
  });
  const started = RunnerPairStartResponse.safeParse(start.json);
  if (start.status !== 200 || !started.success) {
    throw new PairingFailed(`server refused to start pairing (HTTP ${start.status})`);
  }
  const { pairingId, userCode, pollSecret } = started.data;
  opts.print(formatUserCode(userCode));
  opts.print('Approve this code in Hector → Settings → Runners');
  opts.print('Waiting for approval…');

  const deadline = now() + PAIRING_WINDOW_MS;
  for (;;) {
    if (now() >= deadline) throw new PairingFailed('pairing code expired; run `hector pair` again');
    await sleep(pollIntervalMs);
    const poll = await postJson(doFetch, `${server}/api/v1/runners/pair/poll`, { pairingId, pollSecret }).catch(
      () => undefined,
    );
    if (poll === undefined || poll.status === 429 || poll.status >= 500) continue;
    if (poll.status === 404) throw new PairingFailed('pairing code expired or was not found; run `hector pair` again');
    const result = RunnerPairPollResponse.safeParse(poll.json);
    if (poll.status !== 200 || !result.success)
      throw new PairingFailed(`unexpected pairing response (HTTP ${poll.status})`);
    if (result.data.status === 'pending') continue;
    const workspace = defaultWorkspace(opts.home);
    await mkdir(workspace, { recursive: true });
    const config: RunnerConfig = {
      server,
      runnerId: result.data.runnerId,
      token: result.data.token,
      allowedDirs: [workspace],
      capabilities,
      models: [],
      mcp: {},
      env: [],
    };
    await writeConfig(opts.configPath, config);
    opts.print(`Paired. Runner ${config.runnerId} saved to ${opts.configPath}`);
    return config;
  }
}
