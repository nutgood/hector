import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock, systemClock } from '@hector/core';
import { runners } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { BrowserLiveServerMessage } from '@hector/protocol';
import { createApp } from '../../../services/api/src/app';
import { generateToken, hashToken } from '../../../services/api/src/auth/tokens';
import { BrowserLiveClose, MAX_LIVE_VIEWS } from '../../../services/api/src/routes/browser-live';
import { type RunningBroker, startBroker } from '../../../services/api/src/runners/broker';
import { createBrokerClient } from '../../../services/api/src/runners/broker-client';
import { createWsRuntime, type RunningServer, startServer } from '../../../services/api/src/server';
import { testDeps, testInternalToken } from '../../../services/api/src/test-helpers';
import { seedSession, seedUser } from '../../../services/api/src/test-seed';
import type { ResolvedConfig } from './config';
import type { BrowserHost } from './runner/browser';
import { runRunner } from './runner/loop';
import { ensureChromium, startTestSite, type TestSite } from './test-fixtures/browser-site';

const TIMEOUT_MS = 120_000;

let tdb: TestDatabase;
let broker: RunningBroker;
let server: RunningServer;
let root: string;
let site: TestSite;
let ownerAccess = '';
let memberAccess = '';
let ownerId = '';
let browserRunnerId = '';
let plainRunnerId = '';
let privateRunnerId = '';
let stopRunner: AbortController;
let runnerDone: Promise<void>;
let browser: BrowserHost | undefined;
const runnerLog: string[] = [];

interface LiveSocket {
  messages: BrowserLiveServerMessage[];
  opened: Promise<void>;
  closed: Promise<{ code: number; reason: string }>;
  send(message: unknown): void;
  close(): void;
}

function liveUrl(runnerId: string): string {
  return `ws://127.0.0.1:${server.port}/api/v1/runners/${runnerId}/browser/live`;
}

function openLive(runnerId: string, access: string): LiveSocket {
  const socket = new WebSocket(liveUrl(runnerId), { headers: { Authorization: `Bearer ${access}` } });
  const messages: BrowserLiveServerMessage[] = [];
  socket.addEventListener('message', (event) => {
    messages.push(BrowserLiveServerMessage.parse(JSON.parse(String(event.data))));
  });
  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('close', () => reject(new Error('closed before opening')));
  });
  opened.catch(() => undefined);
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason }));
  });
  return {
    messages,
    opened,
    closed,
    send: (message) => socket.send(JSON.stringify(message)),
    close: () => socket.close(1000, 'done'),
  };
}

function handshake(runnerId: string, access: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${server.port}/api/v1/runners/${runnerId}/browser/live`, {
    headers: { Upgrade: 'websocket', Authorization: `Bearer ${access}` },
  });
}

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(20);
  }
}

async function ownerSnapshot(): Promise<string> {
  const outcome = await browser?.call(ownerId, 'browser_snapshot', {}, new AbortController().signal);
  if (outcome?.ok !== true) throw new Error('snapshot failed');
  const value = outcome.value as { content?: { text?: string }[] };
  return (value.content ?? []).map((part) => part.text ?? '').join('\n');
}

function liveRequestsFinished(): number {
  return runnerLog.filter((line) => line.includes('type=browser.live') && line.includes('status=ok')).length;
}

async function insertRunner(values: { capabilities: string[]; shared: boolean; token?: string }): Promise<string> {
  const rows = await tdb.auth
    .insert(runners)
    .values({
      ownerId,
      name: 'Live Mac',
      kind: 'personal',
      platform: 'test-os',
      tokenHash: hashToken(values.token ?? generateToken('runner')),
      capabilities: values.capabilities,
      sharedWithHousehold: values.shared,
    })
    .returning({ id: runners.id });
  return rows[0]?.id ?? '';
}

beforeAll(async () => {
  await ensureChromium();
  tdb = await createTestDatabase();
  site = startTestSite();
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-browser-live-itest-')));
  const home = join(root, 'home');
  const workspace = join(root, 'workspace');
  await mkdir(home, { recursive: true });
  await mkdir(workspace, { recursive: true });

  broker = startBroker({
    db: tdb.auth,
    clock: systemClock,
    logger: testDeps().deps.logger,
    internalToken: testInternalToken,
    port: 0,
  });
  const ctx = testDeps({
    clock: new FakeClock(),
    db: { app: tdb.app, auth: tdb.auth },
    env: { HECTOR_SHUTDOWN_DRAIN_MS: '0' },
    broker: createBrokerClient({ url: `http://127.0.0.1:${broker.port}`, token: testInternalToken }),
  });
  const ws = createWsRuntime();
  server = startServer(ctx.deps, createApp(ctx.deps, { peerAddress: () => '203.0.113.72', ws: ws.options }), {
    port: 0,
    ws,
  });
  ownerId = await seedUser(tdb.auth, { role: 'admin' });
  const memberId = await seedUser(tdb.auth, { role: 'member' });
  ownerAccess = (await seedSession(tdb.auth, { userId: ownerId, now: ctx.clock.now() })).accessToken;
  memberAccess = (await seedSession(tdb.auth, { userId: memberId, now: ctx.clock.now() })).accessToken;

  const token = generateToken('runner');
  browserRunnerId = await insertRunner({ capabilities: [], shared: true, token });
  plainRunnerId = await insertRunner({ capabilities: ['shell'], shared: true });
  privateRunnerId = await insertRunner({ capabilities: ['browser'], shared: false });

  const config: ResolvedConfig = {
    server: `http://127.0.0.1:${broker.port}`,
    runnerId: browserRunnerId,
    token,
    allowedDirs: [workspace],
    capabilities: ['shell'],
    models: [],
    mcp: {},
    env: [],
    browser: { enabled: true, headless: true },
  };
  stopRunner = new AbortController();
  runnerDone = runRunner({
    config,
    configPath: join(home, '.config', 'hector', 'runner.json'),
    sandbox: false,
    version: '9.9.9-test',
    platform: 'test-os',
    signal: stopRunner.signal,
    log: (line) => runnerLog.push(line),
    home,
    processEnv: { ...process.env, HOME: process.env.HOME ?? home },
    reconnect: { minMs: 50, maxMs: 200 },
    onBrowser: (host) => {
      browser = host;
    },
    browserTrustedOrigins: [site.origin],
  });
  await eventually(() => broker.online().includes(browserRunnerId));
  const opened = await browser?.call(
    ownerId,
    'browser_navigate',
    { url: site.url('/live') },
    new AbortController().signal,
  );
  expect(opened?.ok).toBe(true);
}, TIMEOUT_MS);

afterAll(async () => {
  stopRunner?.abort();
  await runnerDone?.catch(() => undefined);
  await server?.shutdown();
  await broker?.stop();
  site?.stop();
  await tdb?.close();
  await rm(root, { recursive: true, force: true });
}, TIMEOUT_MS);

test(
  "the owner's live socket relays frames, forwards input, and closing it cancels the runner stream",
  async () => {
    const live = openLive(browserRunnerId, ownerAccess);
    await live.opened;
    await eventually(() => live.messages.some((message) => message.type === 'frame'), 15_000);
    const frame = live.messages.find((message) => message.type === 'frame');
    expect(frame).toMatchObject({ type: 'frame', url: site.url('/live') });
    if (frame?.type !== 'frame') throw new Error('expected a frame');
    expect(frame.data.startsWith('/9j/')).toBe(true);
    expect(frame.w).toBeGreaterThan(100);
    expect(frame.h).toBeGreaterThan(100);

    live.send({ type: 'input', event: { type: 'click', x: 100, y: 40 } });
    live.send({ type: 'input', event: { type: 'click', x: 100, y: 120 } });
    live.send({ type: 'input', event: { type: 'text', text: 'Ada' } });
    await eventually(async () => {
      const text = await ownerSnapshot();
      return text.includes('live click landed') && text.includes('typed Ada');
    });
    expect(live.messages.filter((message) => message.type === 'input-error')).toEqual([]);

    const finishedBefore = liveRequestsFinished();
    live.close();
    await live.closed;
    await eventually(() => liveRequestsFinished() === finishedBefore + 1);
  },
  TIMEOUT_MS,
);

test(
  'a household member on a shared runner only reaches their own profile, which is not running',
  async () => {
    const live = openLive(browserRunnerId, memberAccess);
    expect(await live.closed).toEqual({ code: BrowserLiveClose.failed, reason: 'browser_not_running' });
    expect(live.messages).toEqual([]);
    expect(browser?.instances().map((instance) => instance.userId)).toEqual([ownerId]);
  },
  TIMEOUT_MS,
);

test(
  'an invalid client message closes the socket',
  async () => {
    const live = openLive(browserRunnerId, ownerAccess);
    await live.opened;
    live.send({ type: 'input', event: { type: 'key', key: 'F12' } });
    expect(await live.closed).toEqual({ code: BrowserLiveClose.badMessage, reason: 'bad_message' });
  },
  TIMEOUT_MS,
);

test(
  'live views per user and runner are capped and a closed one frees its slot',
  async () => {
    const views = Array.from({ length: MAX_LIVE_VIEWS }, () => openLive(browserRunnerId, ownerAccess));
    for (const view of views) {
      await view.opened;
      await eventually(() => view.messages.some((message) => message.type === 'frame'), 15_000);
    }
    const extra = openLive(browserRunnerId, ownerAccess);
    expect(await extra.closed).toEqual({ code: BrowserLiveClose.tooManyViews, reason: 'too_many_live_views' });

    const finishedBefore = liveRequestsFinished();
    views[0]?.close();
    await views[0]?.closed;
    await eventually(() => liveRequestsFinished() === finishedBefore + 1);
    const replacement = openLive(browserRunnerId, ownerAccess);
    await replacement.opened;
    await eventually(() => replacement.messages.some((message) => message.type === 'frame'), 15_000);

    for (const view of [views[1], replacement]) {
      view?.close();
      await view?.closed;
    }
    await eventually(() => liveRequestsFinished() === finishedBefore + 3);
  },
  TIMEOUT_MS,
);

const rejected: Record<string, [() => string, () => string, number]> = {
  'a runner without the browser capability': [() => plainRunnerId, () => ownerAccess, 409],
  "another user's unshared runner": [() => privateRunnerId, () => memberAccess, 404],
  'a missing session': [() => browserRunnerId, () => 'not-a-token', 401],
};
for (const [name, [runnerId, access, status]] of Object.entries(rejected)) {
  test(`the handshake is refused for ${name}`, async () => {
    expect((await handshake(runnerId(), access())).status).toBe(status);
  });
}
