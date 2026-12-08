import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock, systemClock } from '@hector/core';
import { eq, runners } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { RunnerChunk } from '@hector/protocol';
import { generateToken, hashToken } from '../auth/tokens';
import { testApp, testDeps, testInternalToken } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import {
  CLOSE_PONG_TIMEOUT,
  CLOSE_REPLACED,
  CLOSE_REVOKED,
  MAX_RUNNER_FRAME_BYTES,
  type RunningBroker,
  startBroker,
} from './broker';
import { BrokerError, createBrokerClient } from './broker-client';
import { connectTestRunner, type TestRunner } from './test-runner';

const TIMEOUT_MS = 60_000;

let tdb: TestDatabase;
let broker: RunningBroker;
let brokerUrl: string;
const openRunners: TestRunner[] = [];

beforeAll(async () => {
  tdb = await createTestDatabase();
  broker = startBroker({
    db: tdb.auth,
    clock: systemClock,
    logger: testDeps().deps.logger,
    internalToken: testInternalToken,
    port: 0,
  });
  brokerUrl = `http://127.0.0.1:${broker.port}`;
}, TIMEOUT_MS);

afterAll(async () => {
  for (const runner of openRunners) runner.close();
  await broker.stop();
  await tdb.close();
}, TIMEOUT_MS);

function wsUrl(port: number): string {
  return `ws://127.0.0.1:${port}/runner/ws`;
}

function client(token = testInternalToken) {
  return createBrokerClient({ url: brokerUrl, token });
}

async function harness(clock = new FakeClock()) {
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth }, broker: client() });
  const app = testApp(ctx, { peer: '203.0.113.60' });
  const userId = await seedUser(tdb.auth, { role: 'member' });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  const request = (path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}) =>
    app.request(path, {
      method: init.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(init.auth === false ? {} : { Authorization: `Bearer ${session.accessToken}` }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  return { ctx, clock, userId, request };
}

async function seedRunner(ownerId: string, opts: { shared?: boolean; revoked?: boolean } = {}) {
  const token = generateToken('runner');
  const rows = await tdb.auth
    .insert(runners)
    .values({
      ownerId,
      name: 'Seeded',
      kind: 'personal',
      platform: 'linux',
      tokenHash: hashToken(token),
      sharedWithHousehold: opts.shared ?? false,
      revokedAt: opts.revoked ? new Date() : null,
    })
    .returning({ id: runners.id });
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('runner insert returned no row');
  return { id, token };
}

function connect(opts: Omit<Parameters<typeof connectTestRunner>[0], 'url'> & { port?: number }) {
  const runner = connectTestRunner({ ...opts, url: wsUrl(opts.port ?? broker.port) });
  openRunners.push(runner);
  return runner;
}

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(10);
  }
}

async function connectOnline(ownerId: string) {
  const seeded = await seedRunner(ownerId);
  const runner = connect({ token: seeded.token, runnerId: seeded.id });
  await eventually(() => broker.online().includes(seeded.id));
  return { ...seeded, runner };
}

test(
  'pairing runs end to end through the http routes and the token connects to the broker',
  async () => {
    const h = await harness();
    const start = await h.request('/api/v1/runners/pair/start', {
      method: 'POST',
      auth: false,
      body: { name: 'Laptop', platform: 'darwin-arm64', capabilities: ['shell', 'fs'] },
    });
    expect(start.status).toBe(200);
    const pairing = (await start.json()) as { pairingId: string; userCode: string; pollSecret: string };
    const poll = { pairingId: pairing.pairingId, pollSecret: pairing.pollSecret };
    const pending = await h.request('/api/v1/runners/pair/poll', { method: 'POST', auth: false, body: poll });
    expect(await pending.json()).toEqual({ status: 'pending' });

    const approve = await h.request('/api/v1/runners/pair/approve', {
      method: 'POST',
      body: { userCode: pairing.userCode.toLowerCase() },
    });
    expect(approve.status).toBe(204);
    expect(h.ctx.auditEvents.map((event) => event.action)).toContain('runner.paired');

    const approved = await h.request('/api/v1/runners/pair/poll', { method: 'POST', auth: false, body: poll });
    const result = (await approved.json()) as { status: string; runnerId: string; token: string };
    expect(result.status).toBe('approved');
    expect(result.token).toMatch(/^hcr_/);
    const again = await h.request('/api/v1/runners/pair/poll', { method: 'POST', auth: false, body: poll });
    expect(again.status).toBe(404);

    const runner = connect({
      token: result.token,
      runnerId: result.runnerId,
      version: '1.2.3',
      platform: 'darwin-arm64',
      capabilities: ['shell', 'fs', 'mcp'],
      allowedDirs: ['/Users/me/src'],
    });
    await eventually(() => broker.online().includes(result.runnerId));
    const list = await h.request('/api/v1/runners');
    const body = (await list.json()) as { items: Record<string, unknown>[] };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: result.runnerId,
      name: 'Laptop',
      version: '1.2.3',
      platform: 'darwin-arm64',
      capabilities: ['shell', 'fs', 'mcp'],
      allowedDirs: ['/Users/me/src'],
      online: true,
    });
    expect(body.items[0]?.lastSeenAt).not.toBeNull();
    runner.close();
    await runner.closed;
  },
  TIMEOUT_MS,
);

test(
  'an expired pairing code cannot be approved or polled',
  async () => {
    const h = await harness();
    const start = await h.request('/api/v1/runners/pair/start', {
      method: 'POST',
      auth: false,
      body: { name: 'Old', platform: 'linux', capabilities: [] },
    });
    const pairing = (await start.json()) as { pairingId: string; userCode: string; pollSecret: string };
    h.clock.advance(600_000);
    const approve = await h.request('/api/v1/runners/pair/approve', {
      method: 'POST',
      body: { userCode: pairing.userCode },
    });
    expect(approve.status).toBe(404);
    const poll = await h.request('/api/v1/runners/pair/poll', {
      method: 'POST',
      auth: false,
      body: { pairingId: pairing.pairingId, pollSecret: pairing.pollSecret },
    });
    expect(poll.status).toBe(404);
  },
  TIMEOUT_MS,
);

test(
  'the runner socket rejects missing, unknown and revoked tokens',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const revoked = await seedRunner(ownerId, { revoked: true });
    const cases: Record<string, string | undefined> = {
      missing: undefined,
      malformed: 'not-a-token',
      unknown: generateToken('runner'),
      'wrong kind': generateToken('access'),
      revoked: revoked.token,
    };
    for (const [name, token] of Object.entries(cases)) {
      const res = await fetch(`${brokerUrl}/runner/ws`, {
        headers: token === undefined ? {} : { Authorization: `Bearer ${token}` },
      });
      expect({ name, status: res.status }).toEqual({ name, status: 401 });
    }
    const runner = connect({ token: revoked.token, runnerId: revoked.id });
    await expect(runner.opened).rejects.toThrow();
    await runner.closed;
    expect(broker.online()).not.toContain(revoked.id);
  },
  TIMEOUT_MS,
);

test(
  'a second connection for the same runner replaces the first with 4409',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const first = await connectOnline(ownerId);
    const second = connect({ token: first.token, runnerId: first.id });
    expect((await first.runner.closed).code).toBe(CLOSE_REPLACED);
    await second.opened;
    await eventually(() => broker.online().includes(first.id));
    const result = await client().rpc(first.id, { type: 'exec', command: 'true', cwd: '/tmp' });
    expect(result.ok).toBe(true);
    second.close();
    await second.closed;
    await eventually(() => !broker.online().includes(first.id));
  },
  TIMEOUT_MS,
);

test(
  'a hello for another runner id closes the socket',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const seeded = await seedRunner(ownerId);
    const runner = connect({ token: seeded.token, runnerId: crypto.randomUUID() });
    expect((await runner.closed).code).toBe(4400);
    expect(broker.online()).not.toContain(seeded.id);
  },
  TIMEOUT_MS,
);

test(
  'rpc streams chunks in order and then the result',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const seeded = await seedRunner(ownerId);
    const runner = connect({
      token: seeded.token,
      runnerId: seeded.id,
      exec: (request) => ({
        chunks: [
          { stream: 'stdout', data: `run ${request.command}\n` },
          { stream: 'stderr', data: 'warn\n' },
          { stream: 'stdout', data: 'done\n' },
        ],
        value: { exitCode: 0 },
      }),
    });
    await eventually(() => broker.online().includes(seeded.id));
    const chunks: RunnerChunk[] = [];
    const result = await client().rpc(
      seeded.id,
      { type: 'exec', command: 'echo hi', cwd: '/tmp' },
      { onChunk: (chunk) => chunks.push(chunk) },
    );
    expect(chunks.map((chunk) => [chunk.stream, chunk.data])).toEqual([
      ['stdout', 'run echo hi\n'],
      ['stderr', 'warn\n'],
      ['stdout', 'done\n'],
    ]);
    expect(result).toMatchObject({ type: 'result', ok: true, value: { exitCode: 0 } });
    const exec = runner.received.find((request) => request.type === 'exec');
    expect(exec).toMatchObject({ v: 1, command: 'echo hi', cwd: '/tmp', timeoutMs: 120_000, id: result.id });
  },
  TIMEOUT_MS,
);

test(
  'aborting an rpc sends cancel to the runner',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const seeded = await seedRunner(ownerId);
    const runner = connect({
      token: seeded.token,
      runnerId: seeded.id,
      exec: () => ({ chunks: [{ stream: 'stdout', data: 'working\n' }], hold: true }),
    });
    await eventually(() => broker.online().includes(seeded.id));
    const controller = new AbortController();
    const call = client().rpc(
      seeded.id,
      { type: 'exec', command: 'sleep 100', cwd: '/tmp' },
      { signal: controller.signal, onChunk: () => controller.abort() },
    );
    await expect(call).rejects.toThrow();
    const exec = await runner.waitFor((request) => request.type === 'exec');
    const cancel = await runner.waitFor((request) => request.type === 'cancel');
    expect(cancel).toMatchObject({ type: 'cancel', targetId: exec.id });
  },
  TIMEOUT_MS,
);

test(
  'an rpc in flight fails with runner_unavailable when the runner disconnects',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const seeded = await seedRunner(ownerId);
    const runner = connect({
      token: seeded.token,
      runnerId: seeded.id,
      exec: () => ({ chunks: [], hold: true }),
    });
    await eventually(() => broker.online().includes(seeded.id));
    const call = client().rpc(seeded.id, { type: 'exec', command: 'sleep 100', cwd: '/tmp' });
    await runner.waitFor((request) => request.type === 'exec');
    runner.close();
    expect(await call).toMatchObject({ ok: false, error: { code: 'runner_unavailable' } });
  },
  TIMEOUT_MS,
);

const frameSizes: Record<string, [contentBytes: number, sent: boolean]> = {
  'a request just under the frame limit reaches the runner': [MAX_RUNNER_FRAME_BYTES - 1024, true],
  'a request over the frame limit is refused before it is sent': [MAX_RUNNER_FRAME_BYTES, false],
};

for (const [name, [contentBytes, sent]] of Object.entries(frameSizes)) {
  test(
    name,
    async () => {
      const ownerId = await seedUser(tdb.auth, { role: 'member' });
      const { id, token } = await seedRunner(ownerId);
      const runner = connect({ token, runnerId: id, fs: () => ({ ok: true }) });
      await eventually(() => broker.online().includes(id));
      const result = await client().rpc(id, {
        type: 'fs.write',
        path: '/tmp/big.txt',
        content: 'x'.repeat(contentBytes),
        mode: 'replace',
      });
      if (sent) {
        expect(result.ok).toBe(true);
        expect(runner.received.filter((request) => request.type === 'fs.write')).toHaveLength(1);
      } else {
        expect(result).toMatchObject({ ok: false, error: { code: 'request_too_large' } });
        expect(runner.received).toEqual([]);
      }
    },
    TIMEOUT_MS,
  );
}

test(
  'rpc to an offline runner returns 503 runner_unavailable',
  async () => {
    const offlineId = crypto.randomUUID();
    const res = await fetch(`${brokerUrl}/internal/rpc`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${testInternalToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        runnerId: offlineId,
        request: { v: 1, id: 'r1', type: 'exec', command: 'true', cwd: '/tmp' },
      }),
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: 'runner_unavailable' } });
    const error = await client()
      .rpc(offlineId, { type: 'fs.list', path: '/tmp' })
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BrokerError);
    expect((error as BrokerError).code).toBe('runner_unavailable');
  },
  TIMEOUT_MS,
);

test(
  'the online long-poll answers at once for a runner that is already online',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const seeded = await connectOnline(ownerId);
    const res = await fetch(`${brokerUrl}/internal/runners/${seeded.id}/online?waitMs=5000`, {
      headers: { Authorization: `Bearer ${testInternalToken}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ online: true });
    expect(await client().waitForOnline(seeded.id, 50)).toBe(true);
    seeded.runner.close();
    await seeded.runner.closed;
  },
  TIMEOUT_MS,
);

test(
  'the online long-poll resolves the moment the runner says hello',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const seeded = await seedRunner(ownerId);
    const startedAt = performance.now();
    const waiting = client().waitForOnline(seeded.id, 5000);
    await Bun.sleep(50);
    expect(broker.online()).not.toContain(seeded.id);
    const runner = connect({ token: seeded.token, runnerId: seeded.id });
    expect(await waiting).toBe(true);
    expect(performance.now() - startedAt).toBeLessThan(4500);
    runner.close();
    await runner.closed;
  },
  TIMEOUT_MS,
);

test(
  'the online long-poll answers online false when the wait expires',
  async () => {
    const startedAt = performance.now();
    const res = await fetch(`${brokerUrl}/internal/runners/${crypto.randomUUID()}/online?waitMs=150`, {
      headers: { Authorization: `Bearer ${testInternalToken}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ online: false });
    const elapsedMs = performance.now() - startedAt;
    expect(elapsedMs).toBeGreaterThanOrEqual(140);
    expect(elapsedMs).toBeLessThan(5000);
    expect(await client().waitForOnline(crypto.randomUUID(), 100)).toBe(false);
  },
  TIMEOUT_MS,
);

test(
  'the online long-poll rejects a non-uuid runner id and a bad waitMs',
  async () => {
    const headers = { Authorization: `Bearer ${testInternalToken}` };
    const notUuid = await fetch(`${brokerUrl}/internal/runners/nope/online?waitMs=10`, { headers });
    expect(notUuid.status).toBe(400);
    const badWait = await fetch(`${brokerUrl}/internal/runners/${crypto.randomUUID()}/online?waitMs=soon`, {
      headers,
    });
    expect(badWait.status).toBe(400);
    const negativeWait = await fetch(`${brokerUrl}/internal/runners/${crypto.randomUUID()}/online?waitMs=-5`, {
      headers,
    });
    expect(negativeWait.status).toBe(400);
  },
  TIMEOUT_MS,
);

test(
  'internal endpoints reject a missing or wrong internal token',
  async () => {
    const cases: Record<string, Record<string, string>> = {
      missing: {},
      wrong: { Authorization: `Bearer ${testInternalToken}x` },
      'wrong length': { Authorization: 'Bearer short' },
    };
    for (const [name, headers] of Object.entries(cases)) {
      const rpc = await fetch(`${brokerUrl}/internal/rpc`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ runnerId: crypto.randomUUID(), request: {} }),
      });
      const online = await fetch(`${brokerUrl}/internal/runners/online`, { headers });
      const wait = await fetch(`${brokerUrl}/internal/runners/${crypto.randomUUID()}/online?waitMs=10`, { headers });
      expect({ name, rpc: rpc.status, online: online.status, wait: wait.status }).toEqual({
        name,
        rpc: 401,
        online: 401,
        wait: 401,
      });
    }
    const error = await client('wrong-internal-token-0123456789abcdef')
      .online()
      .catch((err: unknown) => err);
    expect((error as BrokerError).code).toBe('unauthorized');
  },
  TIMEOUT_MS,
);

test(
  'health and readiness respond',
  async () => {
    expect((await fetch(`${brokerUrl}/healthz`)).status).toBe(200);
    const ready = await fetch(`${brokerUrl}/readyz`);
    expect(await ready.json()).toEqual({ ok: true });
  },
  TIMEOUT_MS,
);

test(
  'runner list falls back to offline when the broker is unreachable',
  async () => {
    const ownerId = await seedUser(tdb.auth, { role: 'member' });
    const online = await connectOnline(ownerId);
    const session = await seedSession(tdb.auth, { userId: ownerId, now: new Date() });
    const ctx = testDeps({
      db: { app: tdb.app, auth: tdb.auth },
      broker: createBrokerClient({ url: 'http://127.0.0.1:1', token: testInternalToken }),
    });
    const res = await testApp(ctx).request('/api/v1/runners', {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string; online: boolean }[] };
    expect(body.items).toEqual([expect.objectContaining({ id: online.id, online: false })]);
  },
  TIMEOUT_MS,
);

test(
  'runners are private unless shared, and shared runners stay read only for others',
  async () => {
    const a = await harness();
    const b = await harness();
    const privateRunner = await seedRunner(a.userId);
    const sharedRunner = await seedRunner(a.userId, { shared: true });
    const listIds = async (h: typeof a) => {
      const body = (await (await h.request('/api/v1/runners')).json()) as { items: { id: string }[] };
      return body.items.map((item) => item.id);
    };
    expect(await listIds(b)).not.toContain(privateRunner.id);
    expect(await listIds(b)).toContain(sharedRunner.id);
    expect(await listIds(a)).toEqual(expect.arrayContaining([privateRunner.id, sharedRunner.id]));

    for (const id of [privateRunner.id, sharedRunner.id]) {
      const patch = await b.request(`/api/v1/runners/${id}`, { method: 'PATCH', body: { name: 'Mine now' } });
      expect(patch.status).toBe(404);
      const del = await b.request(`/api/v1/runners/${id}`, { method: 'DELETE' });
      expect(del.status).toBe(404);
    }
    const stored = await tdb.auth
      .select({ name: runners.name, revokedAt: runners.revokedAt })
      .from(runners)
      .where(eq(runners.id, sharedRunner.id));
    expect(stored[0]).toEqual({ name: 'Seeded', revokedAt: null });

    const patch = await a.request(`/api/v1/runners/${sharedRunner.id}`, {
      method: 'PATCH',
      body: { name: 'Family Mac', sharedWithHousehold: false },
    });
    expect(patch.status).toBe(200);
    expect(await listIds(b)).not.toContain(sharedRunner.id);
    const del = await a.request(`/api/v1/runners/${sharedRunner.id}`, { method: 'DELETE' });
    expect(del.status).toBe(204);
    expect(await listIds(a)).not.toContain(sharedRunner.id);
  },
  TIMEOUT_MS,
);

test(
  'a runner that stops answering pings is closed',
  async () => {
    const fast = startBroker({
      db: tdb.auth,
      clock: systemClock,
      logger: testDeps().deps.logger,
      internalToken: testInternalToken,
      port: 0,
      pingIntervalMs: 20,
      pongTimeoutMs: 150,
    });
    try {
      const ownerId = await seedUser(tdb.auth, { role: 'member' });
      const silent = await seedRunner(ownerId);
      const lively = await seedRunner(ownerId);
      const silentRunner = connect({ token: silent.token, runnerId: silent.id, answerPings: false, port: fast.port });
      const livelyRunner = connect({ token: lively.token, runnerId: lively.id, port: fast.port });
      expect((await silentRunner.closed).code).toBe(CLOSE_PONG_TIMEOUT);
      expect(fast.online()).toEqual([lively.id]);
      livelyRunner.close();
    } finally {
      await fast.stop();
    }
  },
  TIMEOUT_MS,
);

test(
  'last_seen_at is written at most once a minute and a revoked runner is dropped',
  async () => {
    const clock = new FakeClock('2026-12-07T12:00:00.000Z');
    const fast = startBroker({
      db: tdb.auth,
      clock,
      logger: testDeps().deps.logger,
      internalToken: testInternalToken,
      port: 0,
      pingIntervalMs: 10,
    });
    try {
      const ownerId = await seedUser(tdb.auth, { role: 'member' });
      const seeded = await seedRunner(ownerId);
      const runner = connect({ token: seeded.token, runnerId: seeded.id, port: fast.port });
      await eventually(() => fast.online().includes(seeded.id));
      const lastSeen = async () => {
        const rows = await tdb.auth
          .select({ lastSeenAt: runners.lastSeenAt })
          .from(runners)
          .where(eq(runners.id, seeded.id));
        return rows[0]?.lastSeenAt?.toISOString();
      };
      expect(await lastSeen()).toBe('2026-12-07T12:00:00.000Z');
      clock.advance(59_000);
      await Bun.sleep(100);
      expect(await lastSeen()).toBe('2026-12-07T12:00:00.000Z');
      clock.advance(1_000);
      await eventually(async () => (await lastSeen()) === '2026-12-07T12:01:00.000Z');

      await tdb.auth.update(runners).set({ revokedAt: clock.now() }).where(eq(runners.id, seeded.id));
      clock.advance(60_000);
      expect((await runner.closed).code).toBe(CLOSE_REVOKED);
      expect(fast.online()).not.toContain(seeded.id);
    } finally {
      await fast.stop();
    }
  },
  TIMEOUT_MS,
);
