import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { PathResolver } from '../paths';
import { failure, type Outcome, success } from './outcome';

export const MAX_STREAM_BYTES = 256 * 1024;
const PIECE_BYTES = 32 * 1024;
const EXIT_DRAIN_MS = 250;
const BASE_ENV = ['PATH', 'HOME', 'LANG'];

export interface ExecRequest {
  id: string;
  command: string;
  cwd: string;
  env?: Record<string, string> | undefined;
  timeoutMs: number;
}

export interface ExecContext {
  resolver: PathResolver;
  processEnv: NodeJS.ProcessEnv;
  envAllowlist: string[];
  signal: AbortSignal;
  sendChunk(stream: 'stdout' | 'stderr', data: string): void;
}

export function scrubbedEnv(
  processEnv: NodeJS.ProcessEnv,
  allowlist: string[],
  requested: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of [...BASE_ENV, ...allowlist]) {
    const value = processEnv[name];
    if (value !== undefined) env[name] = value;
  }
  for (const [name, value] of Object.entries(requested)) {
    if (allowlist.includes(name)) env[name] = value;
  }
  return env;
}

function truncationMarker(): string {
  return `\n[output truncated after ${MAX_STREAM_BYTES} bytes]\n`;
}

function createStreamForwarder(stream: 'stdout' | 'stderr', ctx: ExecContext) {
  const decoder = new StringDecoder('utf8');
  let sent = 0;
  let truncated = false;
  const emit = (text: string): void => {
    if (text !== '') ctx.sendChunk(stream, text);
  };
  return {
    get truncated(): boolean {
      return truncated;
    },
    write(buffer: Buffer): void {
      if (truncated) return;
      const room = MAX_STREAM_BYTES - sent;
      const kept = buffer.length > room ? buffer.subarray(0, room) : buffer;
      for (let offset = 0; offset < kept.length; offset += PIECE_BYTES) {
        emit(decoder.write(kept.subarray(offset, offset + PIECE_BYTES)));
      }
      sent += kept.length;
      if (buffer.length > room) {
        truncated = true;
        emit(decoder.end());
        emit(truncationMarker());
      }
    },
    end(): void {
      if (!truncated) emit(decoder.end());
    },
  };
}

export function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
}

export async function runExec(request: ExecRequest, ctx: ExecContext): Promise<Outcome> {
  const cwd = await ctx.resolver.existing(request.cwd);
  if (ctx.signal.aborted) return failure('cancelled', 'Request was cancelled');
  const env = scrubbedEnv(ctx.processEnv, ctx.envAllowlist, request.env);
  return new Promise<Outcome>((resolve) => {
    const child = spawn('sh', ['-c', request.command], {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = createStreamForwarder('stdout', ctx);
    const stderr = createStreamForwarder('stderr', ctx);
    let timedOut = false;
    let cancelled = false;
    let exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
    let settled = false;
    let drainTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (outcome: Outcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(drainTimer);
      ctx.signal.removeEventListener('abort', onAbort);
      child.stdout?.destroy();
      child.stderr?.destroy();
      stdout.end();
      stderr.end();
      resolve(outcome);
    };
    const finishExited = (): void => {
      if (cancelled) {
        finish(failure('cancelled', 'Request was cancelled'));
        return;
      }
      finish(
        success({
          exitCode: exit?.code ?? null,
          signal: exit?.signal ?? null,
          timedOut,
          truncated: stdout.truncated || stderr.truncated,
        }),
      );
    };
    const onAbort = (): void => {
      cancelled = true;
      killGroup(child.pid);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, request.timeoutMs);

    child.stdout?.on('data', (data: Buffer) => stdout.write(data));
    child.stderr?.on('data', (data: Buffer) => stderr.write(data));
    child.on('error', () => finish(failure('spawn_failed', 'Command could not be started')));
    child.on('exit', (code, signal) => {
      exit = { code, signal };
      drainTimer = setTimeout(finishExited, EXIT_DRAIN_MS);
    });
    child.on('close', finishExited);
    ctx.signal.addEventListener('abort', onAbort, { once: true });
  });
}
