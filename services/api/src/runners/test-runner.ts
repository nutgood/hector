import { RunnerRequest } from '@hector/protocol';

export interface ExecScript {
  chunks: { stream: 'stdout' | 'stderr'; data: string }[];
  value?: unknown;
  hold?: boolean;
}

export type FsRequest = Extract<RunnerRequest, { type: 'fs.read' | 'fs.write' | 'fs.list' }>;

export interface TestRunnerOptions {
  url: string;
  token: string;
  runnerId: string;
  version?: string;
  platform?: string;
  capabilities?: string[];
  allowedDirs?: string[];
  answerPings?: boolean;
  exec?: (request: Extract<RunnerRequest, { type: 'exec' }>) => ExecScript;
  fs?: (request: FsRequest) => unknown;
}

export interface TestRunner {
  received: RunnerRequest[];
  opened: Promise<void>;
  closed: Promise<{ code: number; reason: string }>;
  waitFor(predicate: (request: RunnerRequest) => boolean, timeoutMs?: number): Promise<RunnerRequest>;
  close(): void;
}

export function connectTestRunner(opts: TestRunnerOptions): TestRunner {
  const socket = new WebSocket(opts.url, { headers: { Authorization: `Bearer ${opts.token}` } });
  const received: RunnerRequest[] = [];
  const waiters: (() => void)[] = [];
  const send = (frame: unknown): void => socket.send(JSON.stringify(frame));

  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => {
      send({
        v: 1,
        type: 'hello',
        runnerId: opts.runnerId,
        version: opts.version ?? '0.0.0-test',
        platform: opts.platform ?? 'test-os',
        capabilities: opts.capabilities ?? ['shell'],
        allowedDirs: opts.allowedDirs ?? ['/tmp'],
      });
      resolve();
    });
    socket.addEventListener('close', () => reject(new Error('runner socket closed before opening')));
  });
  opened.catch(() => undefined);

  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason }));
  });

  function runExec(request: Extract<RunnerRequest, { type: 'exec' }>): void {
    const script = opts.exec?.(request) ?? { chunks: [], value: { exitCode: 0 } };
    for (const chunk of script.chunks) send({ v: 1, type: 'chunk', id: request.id, ...chunk });
    if (!script.hold) send({ v: 1, type: 'result', id: request.id, ok: true, value: script.value ?? null });
  }

  socket.addEventListener('message', (event) => {
    const frame: unknown = JSON.parse(String(event.data));
    if (typeof frame === 'object' && frame !== null && 'type' in frame && frame.type === 'ping') {
      if (opts.answerPings !== false) send({ v: 1, type: 'pong' });
      return;
    }
    const request = RunnerRequest.parse(frame);
    received.push(request);
    for (const wake of waiters.splice(0)) wake();
    if (request.type === 'exec') runExec(request);
    if (
      opts.fs !== undefined &&
      (request.type === 'fs.read' || request.type === 'fs.write' || request.type === 'fs.list')
    ) {
      const value = opts.fs(request);
      if (value instanceof Uint8Array) {
        send({ v: 1, type: 'chunk', id: request.id, stream: 'body', data: Buffer.from(value).toString('base64') });
        send({ v: 1, type: 'result', id: request.id, ok: true, value: { size: value.length } });
      } else {
        send({ v: 1, type: 'result', id: request.id, ok: true, value });
      }
    }
  });

  async function waitFor(predicate: (request: RunnerRequest) => boolean, timeoutMs = 5000): Promise<RunnerRequest> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const match = received.find(predicate);
      if (match !== undefined) return match;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('test runner did not receive the expected request');
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, remaining);
      });
    }
  }

  return { received, opened, closed, waitFor, close: () => socket.close() };
}
