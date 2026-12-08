import { homedir } from 'node:os';
import { brokerUrl, effectiveCapabilities, type ResolvedConfig } from '../config';
import { createPathPolicy, createPathResolver } from '../paths';
import { createDispatcher } from './dispatch';

export const CLOSE_REVOKED = 4401;
export const CLOSE_REPLACED = 4409;
const BROKER_SILENCE_MS = 90_000;
const WATCHDOG_INTERVAL_MS = 15_000;
const STABLE_CONNECTION_MS = 10_000;

export class RunnerStopped extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunnerStopped';
  }
}

export interface ReconnectPolicy {
  minMs: number;
  maxMs: number;
}

export const DEFAULT_RECONNECT: ReconnectPolicy = { minMs: 1000, maxMs: 60_000 };

export function backoffDelay(attempt: number, policy: ReconnectPolicy, random: () => number): number {
  const base = Math.min(policy.maxMs, policy.minMs * 2 ** attempt);
  const jittered = base * (0.8 + 0.4 * random());
  return Math.round(Math.min(policy.maxMs, Math.max(policy.minMs, jittered)));
}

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

interface SessionEnd {
  code: number;
  openedAt: number | undefined;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

function hello(opts: RunnerOptions, allowedDirs: string[]): unknown {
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
  const dispatcher = createDispatcher({
    resolver: createPathResolver(policy, home),
    capabilities: effectiveCapabilities(config),
    envAllowlist: config.env,
    models: config.models,
    modelsApiKey: config.modelsApiKey,
    processEnv: opts.processEnv ?? process.env,
    log,
  });
  const url = brokerUrl(config.server);
  const reconnect = opts.reconnect ?? DEFAULT_RECONNECT;
  const random = opts.random ?? Math.random;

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

      socket.addEventListener('open', () => {
        openedAt = Date.now();
        lastFrameAt = openedAt;
        send(hello(opts, policy.allowedDirs));
        log(`connected server=${config.server}`);
      });
      socket.addEventListener('message', (event) => {
        lastFrameAt = Date.now();
        if (typeof event.data !== 'string') return;
        let frame: unknown;
        try {
          frame = JSON.parse(event.data);
        } catch {
          return;
        }
        void dispatcher.handle(frame, send);
      });
      socket.addEventListener('close', (event) => {
        clearInterval(watchdog);
        signal.removeEventListener('abort', stop);
        dispatcher.abortAll();
        resolve({ code: event.code, openedAt });
      });
      signal.addEventListener('abort', stop, { once: true });
    });
  }

  let attempt = 0;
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
}
