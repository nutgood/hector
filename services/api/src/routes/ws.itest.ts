import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { users } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { getConnInfo } from 'hono/bun';
import { createApp } from '../app';
import { ACCESS_TTL_MS } from '../auth/constants';
import { createDeviceSession, type IssuedSession, revokeDevice } from '../auth/store';
import type { RunningServer } from '../server';
import { createWsRuntime, startServer } from '../server';
import { type TestContext, testDeps } from '../test-helpers';

const TEST_TIMEOUT_MS = 60_000;
const DEFAULT_WAIT_MS = 5_000;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

interface Harness {
  ctx: TestContext;
  running: RunningServer;
  hubSize(): number;
  url: string;
  fetchWs(headers?: Record<string, string>): Promise<Response>;
  stop(): Promise<void>;
}

async function startHarness(revalidateMs?: number): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({
    clock,
    db: { app: tdb.app, auth: tdb.auth },
    env: { HECTOR_SHUTDOWN_DRAIN_MS: '0' },
  });
  const ws = createWsRuntime(revalidateMs === undefined ? undefined : { revalidateMs });
  const app = createApp(ctx.deps, {
    peerAddress: (c) => getConnInfo(c).remote.address ?? '',
    ws: ws.options,
  });
  const running = startServer(ctx.deps, app, { port: 0, ws });
  const origin = `http://127.0.0.1:${running.port}`;
  let stopped = false;
  return {
    ctx,
    running,
    hubSize: () => ws.options.hub.size(),
    url: `${origin}/api/v1/ws`,
    fetchWs: (headers = {}) => fetch(`${origin}/api/v1/ws`, { headers: { Upgrade: 'websocket', ...headers } }),
    stop: async () => {
      if (stopped) {
        return;
      }
      stopped = true;
      await running.shutdown();
    },
  };
}

async function seedUser(): Promise<string> {
  const rows = await tdb.auth
    .insert(users)
    .values({ displayName: 'WS User', email: null, role: 'member', status: 'active' })
    .returning({ id: users.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error('user insert returned no row');
  }
  return row.id;
}

function newSession(ctx: TestContext, userId: string, client: 'web' | 'native'): Promise<IssuedSession> {
  return createDeviceSession(tdb.auth, {
    userId,
    name: 'ws itest device',
    client,
    userAgent: 'ws-itest-agent',
    ip: '203.0.113.9',
    now: ctx.clock.now(),
  });
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function cookie(token: string): Record<string, string> {
  return { Cookie: `__Host-hector_at=${token}` };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`timed out after ${ms}ms: ${label}`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

function openSocket(url: string, headers: Record<string, string>, label: string): Promise<WebSocket> {
  return withTimeout(
    new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(url, { headers });
      ws.addEventListener('open', () => {
        resolve(ws);
      });
      ws.addEventListener('error', (event) => {
        reject(new Error(`websocket error (${label}): ${String(event.type)}`));
      });
    }),
    DEFAULT_WAIT_MS,
    `open ${label}`,
  );
}

function nextMessage(ws: WebSocket, label: string): Promise<string> {
  return withTimeout(
    new Promise<string>((resolve, reject) => {
      ws.addEventListener('message', (event) => {
        resolve(String(event.data));
      });
      ws.addEventListener('error', () => {
        reject(new Error(`websocket error while waiting for message (${label})`));
      });
      ws.addEventListener('close', (event) => {
        reject(new Error(`websocket closed with code ${event.code} while waiting for message (${label})`));
      });
    }),
    DEFAULT_WAIT_MS,
    `message ${label}`,
  );
}

function socketClose(ws: WebSocket, label: string, timeoutMs = DEFAULT_WAIT_MS): Promise<CloseInfo> {
  return withTimeout(
    new Promise<CloseInfo>((resolve, reject) => {
      ws.addEventListener('close', (event) => {
        resolve({ code: event.code, reason: event.reason });
      });
      ws.addEventListener('error', () => {
        reject(new Error(`websocket error while waiting for close (${label})`));
      });
    }),
    timeoutMs,
    `close ${label}`,
  );
}

interface CloseInfo {
  code: number;
  reason: string;
}

async function errorCode(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
  return body.error?.code ?? '';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitHubEmpty(harness: Harness): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (harness.hubSize() > 0) {
    if (Date.now() > deadline) {
      throw new Error(`hub still holds ${harness.hubSize()} connections`);
    }
    await sleep(20);
  }
}

test(
  'bearer auth: hello frame, ping answered with pong, hub tracks the connection',
  async () => {
    const h = await startHarness();
    try {
      const userId = await seedUser();
      const session = await newSession(h.ctx, userId, 'native');
      const ws = await openSocket(h.url, bearer(session.accessToken), 'bearer');
      const hello = JSON.parse(await nextMessage(ws, 'hello')) as Record<string, unknown>;
      expect(hello).toEqual({ type: 'hello', userId, deviceId: session.deviceId });
      expect(h.hubSize()).toBe(1);
      ws.send(JSON.stringify({ type: 'ping' }));
      expect(JSON.parse(await nextMessage(ws, 'pong'))).toEqual({ type: 'pong' });
      ws.close();
      await socketClose(ws, 'bearer');
      await waitHubEmpty(h);
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'cookie auth with matching Origin gets hello',
  async () => {
    const h = await startHarness();
    try {
      const userId = await seedUser();
      const session = await newSession(h.ctx, userId, 'web');
      const ws = await openSocket(
        h.url,
        { ...cookie(session.accessToken), Origin: h.ctx.config.publicOrigin },
        'cookie-ok',
      );
      const hello = JSON.parse(await nextMessage(ws, 'hello')) as Record<string, unknown>;
      expect(hello).toEqual({ type: 'hello', userId, deviceId: session.deviceId });
      ws.close();
      await socketClose(ws, 'cookie-ok');
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'cookie auth with a wrong Origin rejects the upgrade and a plain fetch gets 403 csrf_failed',
  async () => {
    const h = await startHarness();
    try {
      const userId = await seedUser();
      const session = await newSession(h.ctx, userId, 'web');
      const headers = { ...cookie(session.accessToken), Origin: 'https://evil.example' };
      let rejected = false;
      try {
        const ws = await openSocket(h.url, headers, 'wrong-origin');
        ws.close();
      } catch {
        rejected = true;
      }
      expect(rejected).toBe(true);
      const res = await h.fetchWs(headers);
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe('csrf_failed');
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'cookie auth without Origin gets 403 csrf_failed',
  async () => {
    const h = await startHarness();
    try {
      const userId = await seedUser();
      const session = await newSession(h.ctx, userId, 'web');
      const res = await h.fetchWs(cookie(session.accessToken));
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe('csrf_failed');
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'no token gets 401, an expired token gets 401 session_expired',
  async () => {
    const h = await startHarness();
    try {
      const missing = await h.fetchWs();
      expect(missing.status).toBe(401);
      expect(await errorCode(missing)).toBe('unauthorized');

      const userId = await seedUser();
      const session = await newSession(h.ctx, userId, 'native');
      h.ctx.clock.advance(ACCESS_TTL_MS);
      const expired = await h.fetchWs(bearer(session.accessToken));
      expect(expired.status).toBe(401);
      expect(await errorCode(expired)).toBe('session_expired');
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'a plain GET without the Upgrade header gets 426 bad_request',
  async () => {
    const h = await startHarness();
    try {
      const res = await fetch(h.url);
      expect(res.status).toBe(426);
      expect(await errorCode(res)).toBe('bad_request');
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

const badMessageCases: Record<string, { frame: string | Uint8Array }> = {
  'unknown type': { frame: JSON.stringify({ type: 'nope' }) },
  'not json': { frame: 'not json' },
  'extra key': { frame: JSON.stringify({ type: 'ping', x: 1 }) },
  'binary frame': { frame: new Uint8Array([1, 2, 3]) },
};

for (const [name, tc] of Object.entries(badMessageCases)) {
  test(
    `bad message (${name}) closes with 4400 bad_message`,
    async () => {
      const h = await startHarness();
      try {
        const userId = await seedUser();
        const session = await newSession(h.ctx, userId, 'native');
        const ws = await openSocket(h.url, bearer(session.accessToken), name);
        const closing = socketClose(ws, name);
        await nextMessage(ws, `hello ${name}`);
        ws.send(tc.frame);
        expect((await closing).code).toBe(4400);
      } finally {
        await h.stop();
      }
    },
    TEST_TIMEOUT_MS,
  );
}

test(
  'a message over 64 KiB closes with 1009',
  async () => {
    const h = await startHarness();
    try {
      const userId = await seedUser();
      const session = await newSession(h.ctx, userId, 'native');
      const ws = await openSocket(h.url, bearer(session.accessToken), 'oversized');
      const closing = socketClose(ws, 'oversized');
      await nextMessage(ws, 'hello oversized');
      ws.send('x'.repeat(70_000));
      expect((await closing).code).toBe(1009);
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'a revoked device is closed with 4401 at the next revalidation',
  async () => {
    const h = await startHarness(50);
    try {
      const userId = await seedUser();
      const session = await newSession(h.ctx, userId, 'native');
      const ws = await openSocket(h.url, bearer(session.accessToken), 'revoked');
      const closing = socketClose(ws, 'revoked', 2_000);
      await nextMessage(ws, 'hello revoked');
      expect(await revokeDevice(tdb.auth, session.deviceId, 'user', h.ctx.clock.now())).toBe(true);
      expect(await closing).toEqual({ code: 4401, reason: 'session_expired' });
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'a still-valid session stays open across three revalidation intervals',
  async () => {
    const h = await startHarness(50);
    try {
      const userId = await seedUser();
      const session = await newSession(h.ctx, userId, 'native');
      const ws = await openSocket(h.url, bearer(session.accessToken), 'stays-open');
      await nextMessage(ws, 'hello stays-open');
      await sleep(3 * 50 + 250);
      expect(ws.readyState).toBe(WebSocket.OPEN);
      ws.send(JSON.stringify({ type: 'ping' }));
      expect(JSON.parse(await nextMessage(ws, 'pong'))).toEqual({ type: 'pong' });
      ws.close();
      await socketClose(ws, 'stays-open');
    } finally {
      await h.stop();
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'shutdown closes open sockets with 1001 server_shutdown',
  async () => {
    const h = await startHarness();
    const userId = await seedUser();
    const session = await newSession(h.ctx, userId, 'native');
    const ws = await openSocket(h.url, bearer(session.accessToken), 'shutdown');
    const closing = socketClose(ws, 'shutdown');
    await nextMessage(ws, 'hello shutdown');
    await h.running.shutdown();
    expect(await closing).toEqual({ code: 1001, reason: 'server_shutdown' });
    await h.stop();
  },
  TEST_TIMEOUT_MS,
);
