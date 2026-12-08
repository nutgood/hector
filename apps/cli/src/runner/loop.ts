import { homedir } from 'node:os';
import { brokerUrl, effectiveCapabilities, type ResolvedConfig } from '../config';
import { createPathPolicy, createPathResolver } from '../paths';
import { backoffDelay, DEFAULT_RECONNECT, type ReconnectPolicy, sleep } from './backoff';
import { createDispatcher, MAX_FRAME_BYTES } from './dispatch';
import { createMcpHost, type McpHost } from './mcp-host';

export const CLOSE_REVOKED = 4401;
export const CLOSE_REPLACED = 4409;
export const CLOSE_TOO_LARGE = 1009;
const BROKER_SILENCE_MS = 90_000;
const WATCHDOG_INTERVAL_MS = 15_000;
const STABLE_CONNECTION_MS = 10_000;

export class RunnerStopped extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunnerStopped';
  }
}

export { backoffDelay, DEFAULT_RECONNECT, type ReconnectPolicy } from './backoff';

export interface RunnerOptions {
  config: ResolvedConfig;
  configPath: string;
  sandbox: boolean;
  version: string;
  platform: string;
  signal: AbortSignal;
  log(line: string): void;
  home?: string;
  processEnv?: NodeJS.ProcessEnv;
  reconnect?: ReconnectPolicy;
  random?: () => number;
}

export type IncomingFrame =
  | { ok: true; frame: unknown }
  | { ok: false; reason: 'not_text' | 'too_large' | 'invalid_json' };

export function readFrame(data: unknown): IncomingFrame {
  if (typeof data !== 'string') return { ok: false, reason: 'not_text' };
  if (Buffer.byteLength(data) > MAX_FRAME_BYTES) return { ok: false, reason: 'too_large' };
  try {
    return { ok: true, frame: JSON.parse(data) };
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
}

interface SessionEnd {
  code: number;
  openedAt: number | undefined;
}

function hello(opts: RunnerOptions, allowedDirs: string[], mcp: McpHost): unknown {
  const { config } = opts;
  return {
    v: 1,
    type: 'hello',
    runnerId: config.runnerId,
    version: opts.version,
    platform: opts.platform,
    capabilities: effectiveCapabilities(config),
    allowedDirs,
    ...(config.models.length > 0 ? { models: config.models } : {}),
    ...(Object.keys(config.mcp).length > 0 ? { mcp: mcp.tools() } : {}),
  };
}

export async function runRunner(opts: RunnerOptions): Promise<void> {
  const { config, log, signal } = opts;
  const home = opts.home ?? homedir();
  const policy = createPathPolicy({
    allowedDirs: config.allowedDirs,
    home,
    sandbox: opts.sandbox,
    extraDenied: [opts.configPath],
  });
  const resolver = createPathResolver(policy, home);
  const processEnv = opts.processEnv ?? process.env;
  const reconnect = opts.reconnect ?? DEFAULT_RECONNECT;
  const random = opts.random ?? Math.random;
  const mcp = createMcpHost({
    servers: config.mcp,
    resolver,
    processEnv,
    envAllowlist: config.env,
    reconnect,
    random,
    log,
  });
  const dispatcher = createDispatcher({
    resolver,
    capabilities: effectiveCapabilities(config),
    envAllowlist: config.env,
    models: config.models,
    modelsApiKey: config.modelsApiKey,
    processEnv,
    mcp,
    log,
  });
  const url = brokerUrl(config.server);

  function session(): Promise<SessionEnd> {
    return new Promise((resolve) => {
      const socket = new WebSocket(url, { headers: { Authorization: `Bearer ${config.token}` } });
      let openedAt: number | undefined;
      let lastFrameAt = Date.now();
      const send = (frame: unknown): void => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
      };
      const watchdog = setInterval(() => {
        if (Date.now() - lastFrameAt > BROKER_SILENCE_MS) socket.close(4000, 'broker silent');
      }, WATCHDOG_INTERVAL_MS);
      const stop = (): void => socket.close(1000, 'runner stopping');
      const stopWatchingMcp = mcp.onChange(() => {
        if (openedAt !== undefined) send(hello(opts, policy.allowedDirs, mcp));
      });

      socket.addEventListener('open', () => {
        openedAt = Date.now();
        lastFrameAt = openedAt;
        send(hello(opts, policy.allowedDirs, mcp));
        log(`connected server=${config.server}`);
      });
      socket.addEventListener('message', (event) => {
        lastFrameAt = Date.now();
        const incoming = readFrame(event.data);
        if (incoming.ok) {
          void dispatcher.handle(incoming.frame, send);
        } else if (incoming.reason === 'too_large') {
          log('broker sent a frame over the 1 MiB limit');
          socket.close(CLOSE_TOO_LARGE, 'frame too large');
        }
      });
      socket.addEventListener('close', (event) => {
        clearInterval(watchdog);
        stopWatchingMcp();
        signal.removeEventListener('abort', stop);
        dispatcher.abortAll();
        resolve({ code: event.code, openedAt });
      });
      signal.addEventListener('abort', stop, { once: true });
    });
  }

  let attempt = 0;
  mcp.start();
  signal.addEventListener('abort', () => mcp.stop(), { once: true });
  try {
    await mcp.ready();
    while (!signal.aborted) {
      const end = await session();
      if (signal.aborted) return;
      if (end.code === CLOSE_REVOKED) throw new RunnerStopped('runner token was revoked; run `hector pair` again');
      if (end.code === CLOSE_REPLACED) throw new RunnerStopped('another process connected with this runner token');
      const stable = end.openedAt !== undefined && Date.now() - end.openedAt >= STABLE_CONNECTION_MS;
      if (stable) attempt = 0;
      const delay = backoffDelay(attempt, reconnect, random);
      attempt += 1;
      log(`disconnected code=${end.code} reconnectInMs=${delay}`);
      await sleep(delay, signal);
    }
  } finally {
    mcp.stop();
  }
}
