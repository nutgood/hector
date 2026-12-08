import { createHash, timingSafeEqual } from 'node:crypto';
import type { Clock, Logger } from '@hector/core';
import { type Db, ping } from '@hector/db';
import { type RunnerHello, RunnerMessage, RunnerRequest } from '@hector/protocol';
import type { Server, ServerWebSocket } from 'bun';
import { z } from 'zod';
import { tokenKind } from '../auth/tokens';
import { findActiveRunnerByToken, isRunnerActive, recordHello, touchRunner } from './store';

export const MAX_RUNNER_FRAME_BYTES = 1024 * 1024;
export const CLOSE_REPLACED = 4409;
export const CLOSE_PONG_TIMEOUT = 4408;
export const CLOSE_REVOKED = 4401;
export const CLOSE_PROTOCOL = 4400;
const CLOSE_SHUTDOWN = 1001;
const CLOSE_INTERNAL = 1011;
export const MAX_ONLINE_WAIT_MS = 30_000;
const WS_IDLE_TIMEOUT_SEC = 120;
const DEFAULT_RPC_TIMEOUT_MS = 120_000;
const RPC_TIMEOUT_MARGIN_MS = 30_000;

const OnlinePath = /^\/internal\/runners\/([^/]+)\/online$/;
const WaitMs = z.coerce.number().int().min(0).default(0);

export interface BrokerOptions {
  db: Db;
  clock: Clock;
  logger: Logger;
  internalToken: string;
  port: number;
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
  lastSeenIntervalMs?: number;
  rpcTimeoutMarginMs?: number;
  onRpc?: (runnerId: string) => void;
}

export interface RunningBroker {
  port: number;
  online(): string[];
  stop(): Promise<void>;
}

interface SocketData {
  runnerId: string;
}

type RunnerSocket = ServerWebSocket<SocketData>;

interface Connection {
  socket: RunnerSocket;
  runnerId: string;
  ready: boolean;
  lastPongAt: number;
  lastSeenWrittenAt: number;
  pending: Map<string, (frame: string, last: boolean) => void>;
}

const RpcBody = z.strictObject({ runnerId: z.uuid(), request: RunnerRequest });
const RunnerId = z.uuid();

function json(status: number, body: unknown): Response {
  return Response.json(body, { status });
}

function failure(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message } });
}

function bearer(req: Request): string {
  const header = req.headers.get('authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function errorFrame(id: string, code: string, message: string): string {
  return JSON.stringify({ v: 1, type: 'result', id, ok: false, error: { code, message } });
}

function ndjson(frame: string): Response {
  return new Response(`${frame}\n`, { headers: { 'content-type': 'application/x-ndjson' } });
}

function unavailableFrame(id: string): string {
  return errorFrame(id, 'runner_unavailable', 'Runner disconnected');
}

export function startBroker(opts: BrokerOptions): RunningBroker {
  const { db, clock, logger } = opts;
  const pingIntervalMs = opts.pingIntervalMs ?? 30_000;
  const pongTimeoutMs = opts.pongTimeoutMs ?? 90_000;
  const lastSeenIntervalMs = opts.lastSeenIntervalMs ?? 60_000;
  const rpcTimeoutMarginMs = opts.rpcTimeoutMarginMs ?? RPC_TIMEOUT_MARGIN_MS;
  const internalDigest = digest(opts.internalToken);
  const connections = new Map<string, Connection>();
  const bySocket = new WeakMap<RunnerSocket, Connection>();
  const onlineWaiters = new Map<string, Set<(online: boolean) => void>>();
  let stopping = false;

  const isInternal = (req: Request): boolean => timingSafeEqual(digest(bearer(req)), internalDigest);

  const online = (): string[] => [...connections.values()].filter((conn) => conn.ready).map((conn) => conn.runnerId);

  const isReady = (runnerId: string): boolean => connections.get(runnerId)?.ready === true;

  function wakeOnline(runnerId: string): void {
    const waiters = onlineWaiters.get(runnerId);
    if (waiters === undefined) return;
    onlineWaiters.delete(runnerId);
    for (const done of waiters) done(true);
  }

  function waitOnline(req: Request, runnerId: string, waitMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const waiters = onlineWaiters.get(runnerId) ?? new Set<(online: boolean) => void>();
      onlineWaiters.set(runnerId, waiters);
      const settle = (online: boolean): void => {
        clearTimeout(timer);
        waiters.delete(done);
        if (waiters.size === 0 && onlineWaiters.get(runnerId) === waiters) onlineWaiters.delete(runnerId);
        resolve(online);
      };
      const done = (): void => settle(true);
      const timer = setTimeout(() => settle(false), waitMs);
      req.signal.addEventListener('abort', () => settle(false), { once: true });
      waiters.add(done);
    });
  }

  async function acceptRunner(req: Request, server: Server<SocketData>): Promise<Response | undefined> {
    const token = bearer(req);
    const runnerId = tokenKind(token) === 'runner' ? await findActiveRunnerByToken(db, token) : null;
    if (runnerId === null) return failure(401, 'unauthorized', 'Invalid runner token');
    if (server.upgrade(req, { data: { runnerId } })) return undefined;
    return failure(426, 'upgrade_required', 'WebSocket upgrade required');
  }

  async function handleHello(conn: Connection, hello: RunnerHello): Promise<void> {
    if (hello.runnerId !== conn.runnerId) {
      conn.socket.close(CLOSE_PROTOCOL, 'runner id mismatch');
      return;
    }
    const now = clock.now();
    let active: boolean;
    try {
      active = await recordHello(db, { ...hello, now });
    } catch (err) {
      logger.error({ err, runnerId: conn.runnerId }, 'runner hello could not be recorded');
      conn.socket.close(CLOSE_INTERNAL, 'internal error');
      return;
    }
    if (!active) {
      conn.socket.close(CLOSE_REVOKED, 'revoked');
      return;
    }
    conn.lastSeenWrittenAt = now.getTime();
    if (connections.get(conn.runnerId) === conn) conn.ready = true;
    logger.info({ runnerId: conn.runnerId, version: hello.version, platform: hello.platform }, 'runner online');
    if (conn.ready) wakeOnline(conn.runnerId);
  }

  function noteSeen(conn: Connection): void {
    const now = clock.now();
    if (!conn.ready || now.getTime() - conn.lastSeenWrittenAt < lastSeenIntervalMs) return;
    conn.lastSeenWrittenAt = now.getTime();
    touchRunner(db, conn.runnerId, now).then(
      (active) => {
        if (!active) conn.socket.close(CLOSE_REVOKED, 'revoked');
      },
      (err: unknown) => logger.warn({ err, runnerId: conn.runnerId }, 'runner last_seen update failed'),
    );
  }

  function onMessage(conn: Connection, raw: string | Buffer): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
    } catch {
      logger.warn({ runnerId: conn.runnerId }, 'runner sent invalid json');
      return;
    }
    const message = RunnerMessage.safeParse(parsed);
    if (!message.success) {
      logger.warn({ runnerId: conn.runnerId }, 'runner sent an invalid frame');
      return;
    }
    noteSeen(conn);
    const frame = message.data;
    switch (frame.type) {
      case 'hello':
        void handleHello(conn, frame);
        return;
      case 'ping':
        conn.socket.send(JSON.stringify({ v: 1, type: 'pong' }));
        return;
      case 'pong':
        conn.lastPongAt = clock.now().getTime();
        return;
      case 'chunk':
        conn.pending.get(frame.id)?.(JSON.stringify(frame), false);
        return;
      case 'result': {
        const deliver = conn.pending.get(frame.id);
        conn.pending.delete(frame.id);
        deliver?.(JSON.stringify(frame), true);
        return;
      }
    }
  }

  function onClose(conn: Connection): void {
    if (connections.get(conn.runnerId) === conn) connections.delete(conn.runnerId);
    const pending = [...conn.pending];
    conn.pending.clear();
    for (const [id, deliver] of pending) deliver(unavailableFrame(id), true);
    logger.info({ runnerId: conn.runnerId }, 'runner disconnected');
  }

  async function rpc(req: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return failure(400, 'invalid_json', 'Request body is not valid JSON');
    }
    const parsed = RpcBody.safeParse(body);
    if (!parsed.success) return failure(400, 'validation_failed', 'Request validation failed');
    const { runnerId, request } = parsed.data;
    if (request.type === 'cancel') return failure(400, 'validation_failed', 'cancel is sent by the broker');
    const serialized = JSON.stringify(request);
    if (Buffer.byteLength(serialized) > MAX_RUNNER_FRAME_BYTES) {
      return ndjson(errorFrame(request.id, 'request_too_large', 'Request exceeds the 1 MiB frame limit'));
    }
    const conn = connections.get(runnerId);
    if (conn === undefined || !conn.ready) return failure(503, 'runner_unavailable', 'Runner is not connected');
    if (conn.pending.has(request.id)) return failure(409, 'duplicate_request', 'Request id is already in flight');
    if (!(await isRunnerActive(db, runnerId))) {
      conn.socket.close(CLOSE_REVOKED, 'revoked');
      return failure(403, 'runner_revoked', 'Runner is revoked');
    }
    opts.onRpc?.(runnerId);
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    let open = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finishStream = (): void => {
      clearTimeout(timer);
      if (!open) return;
      open = false;
      streamController?.close();
    };
    const deliver = (frame: string, last: boolean): void => {
      if (!open) return;
      streamController?.enqueue(encoder.encode(`${frame}\n`));
      if (last) finishStream();
    };
    const cancelOnRunner = (): void => {
      conn.socket.send(JSON.stringify({ v: 1, type: 'cancel', id: crypto.randomUUID(), targetId: request.id }));
    };
    const abandon = (): void => {
      if (conn.pending.get(request.id) !== deliver) return;
      conn.pending.delete(request.id);
      finishStream();
      cancelOnRunner();
    };
    const expire = (): void => {
      if (conn.pending.get(request.id) !== deliver) return;
      conn.pending.delete(request.id);
      deliver(errorFrame(request.id, 'timeout', 'Runner did not answer in time'), true);
      cancelOnRunner();
    };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
      cancel() {
        open = false;
        abandon();
      },
    });
    conn.pending.set(request.id, deliver);
    req.signal.addEventListener('abort', abandon, { once: true });
    if (request.type !== 'browser.live') {
      timer = setTimeout(
        expire,
        (request.type === 'exec' ? request.timeoutMs : DEFAULT_RPC_TIMEOUT_MS) + rpcTimeoutMarginMs,
      );
    }
    if (conn.socket.send(serialized) === 0) {
      conn.pending.delete(request.id);
      deliver(unavailableFrame(request.id), true);
    }
    return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
  }

  async function onlineFor(req: Request, runnerId: string): Promise<Response> {
    if (!RunnerId.safeParse(runnerId).success) return failure(400, 'validation_failed', 'Runner id must be a uuid');
    const waitMs = WaitMs.safeParse(new URL(req.url).searchParams.get('waitMs') ?? '0');
    if (!waitMs.success) return failure(400, 'validation_failed', 'waitMs must be a non-negative integer');
    if (isReady(runnerId)) return json(200, { online: true });
    const online = await waitOnline(req, runnerId, Math.min(MAX_ONLINE_WAIT_MS, waitMs.data));
    return json(200, { online });
  }

  async function route(req: Request, server: Server<SocketData>): Promise<Response | undefined> {
    const path = new URL(req.url).pathname;
    const key = `${req.method} ${path}`;
    if (key === 'GET /healthz') return json(200, { ok: true });
    if (key === 'GET /readyz') {
      const ready = !stopping && (await ping(db, 1000));
      return json(ready ? 200 : 503, { ok: ready });
    }
    if (key === 'GET /runner/ws') return acceptRunner(req, server);
    if (path.startsWith('/internal/') && !isInternal(req)) {
      return failure(401, 'unauthorized', 'Invalid internal token');
    }
    if (key === 'POST /internal/rpc') return rpc(req);
    if (key === 'GET /internal/runners/online') return json(200, { runnerIds: online() });
    const onlineRunnerId = OnlinePath.exec(path)?.[1];
    if (req.method === 'GET' && onlineRunnerId !== undefined) return await onlineFor(req, onlineRunnerId);
    return failure(404, 'not_found', 'Not found');
  }

  const server = Bun.serve<SocketData>({
    port: opts.port,
    idleTimeout: 0,
    fetch: async (req, srv) => {
      try {
        return await route(req, srv);
      } catch (err) {
        logger.error({ err }, 'broker request failed');
        return failure(500, 'internal', 'Internal server error');
      }
    },
    websocket: {
      maxPayloadLength: MAX_RUNNER_FRAME_BYTES,
      idleTimeout: WS_IDLE_TIMEOUT_SEC,
      open(socket) {
        const now = clock.now().getTime();
        const conn: Connection = {
          socket,
          runnerId: socket.data.runnerId,
          ready: false,
          lastPongAt: now,
          lastSeenWrittenAt: 0,
          pending: new Map(),
        };
        bySocket.set(socket, conn);
        const previous = connections.get(conn.runnerId);
        connections.set(conn.runnerId, conn);
        previous?.socket.close(CLOSE_REPLACED, 'replaced');
      },
      message(socket, raw) {
        const conn = bySocket.get(socket);
        if (conn !== undefined) onMessage(conn, raw);
      },
      close(socket) {
        const conn = bySocket.get(socket);
        if (conn !== undefined) onClose(conn);
      },
    },
  });

  const pingTimer = setInterval(() => {
    const now = clock.now().getTime();
    for (const conn of connections.values()) {
      if (now - conn.lastPongAt > pongTimeoutMs) {
        conn.socket.close(CLOSE_PONG_TIMEOUT, 'pong timeout');
      } else {
        conn.socket.send(JSON.stringify({ v: 1, type: 'ping' }));
      }
    }
  }, pingIntervalMs);

  const port = server.port;
  if (port === undefined) throw new Error('broker server has no port');
  return {
    port,
    online,
    stop: async () => {
      stopping = true;
      clearInterval(pingTimer);
      const waiting = [...onlineWaiters.values()];
      onlineWaiters.clear();
      for (const waiters of waiting) for (const done of waiters) done(false);
      for (const conn of connections.values()) conn.socket.close(CLOSE_SHUTDOWN, 'broker shutdown');
      await server.stop(true);
    },
  };
}
