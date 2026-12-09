import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock, systemClock } from '@hector/core';
import { eq, runners } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import {
  type MockModelServer,
  type MockStepScript,
  startMockModelServer,
} from '../../../packages/agent-core/src/test-mock-server';
import { generateToken, hashToken } from '../../../services/api/src/auth/tokens';
import { type RunningBroker, startBroker } from '../../../services/api/src/runners/broker';
import { createBrokerClient } from '../../../services/api/src/runners/broker-client';
import { testApp, testDeps, testInternalToken } from '../../../services/api/src/test-helpers';
import { seedSession, seedUser } from '../../../services/api/src/test-seed';
import type { ResolvedConfig } from './config';
import type { BrowserHost } from './runner/browser';
import { runRunner } from './runner/loop';
import { ensureChromium, startTestSite, type TestSite } from './test-fixtures/browser-site';

const TIMEOUT_MS = 120_000;

let tdb: TestDatabase;
let broker: RunningBroker;
let root: string;
let site: TestSite;
let userId = '';
let runnerId = '';
let providerId = '';
let access = '';
let app: ReturnType<typeof testApp>;
let stopRunner: AbortController;
let runnerDone: Promise<void>;
let browser: BrowserHost | undefined;
const mock: MockModelServer = startMockModelServer();

interface ChatEvent {
  type: string;
  [key: string]: unknown;
}

interface Part {
  type: string;
  name?: string;
  output?: unknown;
  isError?: boolean;
  thumbnail?: { mediaType: string; data: string };
  thumbnailOmitted?: boolean;
}

interface InboxItem {
  title: string;
  kind: string;
  priority: string;
  approvalId: string | null;
}

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(20);
  }
}

async function request(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  return await app.request(path, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${access}`, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function json<T>(res: Response, status = 200): Promise<T> {
  expect(res.status).toBe(status);
  return (await res.json()) as T;
}

async function chatThread(model: string, steps: MockStepScript[]): Promise<string> {
  mock.setScript(model, { deltas: [], steps });
  const chain = await request('/api/v1/me/model-chain', { method: 'PUT', body: { chain: [`${providerId}/${model}`] } });
  expect(chain.status).toBe(200);
  const { thread } = await json<{ thread: { id: string } }>(
    await request('/api/v1/threads', { method: 'POST', body: {} }),
    201,
  );
  expect((await request(`/api/v1/threads/${thread.id}`, { method: 'PATCH', body: { runnerId } })).status).toBe(200);
  return thread.id;
}

function toolCall(id: string, name: string, input: unknown): MockStepScript {
  return { toolCalls: [{ id, name, args: [JSON.stringify(input)] }] };
}

function cursor(res: Response) {
  expect(res.status).toBe(200);
  const body = res.body;
  if (body === null) throw new Error('missing response body');
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async (): Promise<ChatEvent | null> => {
    for (;;) {
      const boundary = buffer.indexOf('\n\n');
      if (boundary !== -1) {
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (line.startsWith('data: ')) return JSON.parse(line.slice('data: '.length)) as ChatEvent;
        continue;
      }
      const chunk = await reader.read();
      if (chunk.done) return null;
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
  return {
    async until(type: string): Promise<ChatEvent> {
      for (;;) {
        const event = await next();
        if (event === null) throw new Error(`stream ended before ${type}`);
        if (event.type === type) return event;
      }
    },
    async rest(): Promise<ChatEvent[]> {
      const seen: ChatEvent[] = [];
      for (let event = await next(); event !== null; event = await next()) seen.push(event);
      return seen;
    },
  };
}

function send(threadId: string) {
  return request(`/api/v1/threads/${threadId}/messages`, {
    method: 'POST',
    body: { content: 'go', attachmentIds: [] },
  }).then(cursor);
}

async function decide(approvalId: string, decision: 'approve' | 'deny'): Promise<void> {
  expect((await request(`/api/v1/approvals/${approvalId}`, { method: 'POST', body: { decision } })).status).toBe(200);
}

async function toolResults(threadId: string): Promise<Part[]> {
  const detail = await json<{ messages: { role: string; parts: Part[] }[] }>(
    await request(`/api/v1/threads/${threadId}`),
  );
  const parts = detail.messages.filter((message) => message.role === 'assistant').at(-1)?.parts ?? [];
  return parts.filter((part) => part.type === 'tool-result');
}

function outputText(part: Part | undefined): string {
  return JSON.stringify(part?.output ?? null);
}

async function inboxFor(approvalId: string): Promise<InboxItem | undefined> {
  const page = await json<{ items: InboxItem[] }>(await request('/api/v1/inbox'));
  return page.items.find((item) => item.approvalId === approvalId);
}

beforeAll(async () => {
  await ensureChromium();
  tdb = await createTestDatabase();
  site = startTestSite();
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-browser-itest-')));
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
    broker: createBrokerClient({ url: `http://127.0.0.1:${broker.port}`, token: testInternalToken }),
    approvalTiming: { pollMs: 20, timeoutMs: TIMEOUT_MS },
  });
  app = testApp(ctx, { peer: '203.0.113.71' });
  userId = await seedUser(tdb.auth, { role: 'admin' });
  access = (await seedSession(tdb.auth, { userId, now: ctx.clock.now() })).accessToken;

  const provider = await json<{ provider: { id: string } }>(
    await request('/api/v1/admin/providers', {
      method: 'POST',
      body: {
        name: 'Mock',
        kind: 'openai_compatible',
        baseUrl: `${mock.baseUrl}/v1`,
        apiKey: 'mock-key',
        models: ['browse', 'screenshot', 'takeover-done', 'takeover-cancel'],
        enabled: true,
      },
    }),
    201,
  );
  providerId = provider.provider.id;

  const token = generateToken('runner');
  const inserted = await tdb.auth
    .insert(runners)
    .values({ ownerId: userId, name: 'Itest Mac', kind: 'personal', platform: 'test-os', tokenHash: hashToken(token) })
    .returning({ id: runners.id });
  runnerId = inserted[0]?.id ?? '';
  const config: ResolvedConfig = {
    server: `http://127.0.0.1:${broker.port}`,
    runnerId,
    token,
    allowedDirs: [workspace],
    capabilities: ['shell', 'fs'],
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
    log: () => undefined,
    home,
    processEnv: { ...process.env, HOME: process.env.HOME ?? home },
    reconnect: { minMs: 50, maxMs: 200 },
    onBrowser: (host) => {
      browser = host;
    },
    browserTrustedOrigins: [site.origin],
  });
  await eventually(() => broker.online().includes(runnerId));
  await eventually(async () => {
    const rows = await tdb.auth.select().from(runners).where(eq(runners.id, runnerId));
    const servers = rows[0]?.mcpTools as { server: string }[] | null;
    return servers?.some((entry) => entry.server === 'browser') ?? false;
  });
}, TIMEOUT_MS);

afterAll(async () => {
  stopRunner?.abort();
  await runnerDone?.catch(() => undefined);
  await broker.stop();
  mock.stop();
  site.stop();
  await tdb.close();
  await rm(root, { recursive: true, force: true });
}, TIMEOUT_MS);

test(
  'the runner advertises the browser capability and reports the allowlisted tools',
  async () => {
    const rows = await tdb.auth.select().from(runners).where(eq(runners.id, runnerId));
    expect(rows[0]?.capabilities).toEqual(['shell', 'fs', 'browser']);
    const servers = rows[0]?.mcpTools as { server: string; tools: { name: string }[] }[];
    expect(servers.map((entry) => entry.server)).toEqual(['browser']);
    expect(servers[0]?.tools).toHaveLength(9);
  },
  TIMEOUT_MS,
);

test(
  "a chat turn browses a local page in the turn user's profile, asking before the tier 2 click",
  async () => {
    const threadId = await chatThread('browse', [
      toolCall('b-1', 'browser_navigate', { url: site.url() }),
      toolCall('b-2', 'browser_click', { element: 'Press button', target: '#press' }),
      toolCall('b-3', 'browser_snapshot', {}),
      { deltas: ['done'] },
    ]);
    const stream = await send(threadId);
    const ask = await stream.until('approval-request');
    expect(ask).toMatchObject({
      kind: 'tool',
      reason: null,
      tool: 'browser_click',
      tier: 2,
      tainted: true,
      runner: { id: runnerId, name: 'Itest Mac', kind: 'personal' },
    });
    await decide(String(ask.approvalId), 'approve');
    const rest = await stream.rest();
    expect(rest.filter((event) => event.type === 'approval-request')).toEqual([]);
    expect(rest.at(-1)?.type).toBe('finish');

    const results = await toolResults(threadId);
    expect(results.map((part) => [part.name, part.isError])).toEqual([
      ['browser_navigate', false],
      ['browser_click', false],
      ['browser_snapshot', false],
    ]);
    expect(outputText(results[2])).toContain('button was clicked');

    const offered = mock.requestBody('browse', 0) as { tools?: { function: { name: string } }[] };
    const names = (offered.tools ?? []).map((tool) => tool.function.name);
    expect(names).toEqual(expect.arrayContaining(['browser_navigate', 'browser_click', 'browser_request_takeover']));
    expect(names.filter((name) => name.startsWith('mcp__'))).toEqual([]);
    expect(JSON.stringify(mock.requestBody('browse', 0))).toContain('call browser_request_takeover');

    expect(browser?.instances().map((instance) => instance.userId)).toEqual([userId]);
  },
  TIMEOUT_MS,
);

test(
  'a screenshot reaches the model as an image and the client as a stored thumbnail',
  async () => {
    const threadId = await chatThread('screenshot', [
      toolCall('s-1', 'browser_navigate', { url: site.url() }),
      toolCall('s-2', 'browser_take_screenshot', {}),
      { deltas: ['a test page'] },
    ]);
    const stream = await send(threadId);
    const streamed = (await stream.rest()).filter((event) => event.type === 'tool-result');
    const shot = streamed.find((event) => event.name === 'browser_take_screenshot');
    expect(shot).toMatchObject({ isError: false, thumbnail: { mediaType: 'image/png' } });
    expect(JSON.stringify(shot?.output)).not.toContain('content omitted');

    const stored = (await toolResults(threadId)).find((part) => part.name === 'browser_take_screenshot');
    expect(stored?.thumbnail?.data).toBe((shot?.thumbnail as { data: string } | undefined)?.data);
    expect(stored?.thumbnail?.data.startsWith('iVBORw0KGgo')).toBe(true);

    const messages = mock.requestBody('screenshot', 2).messages as { role: string; content: unknown }[];
    const image = messages.at(-1);
    expect(image?.role).toBe('user');
    expect(JSON.stringify(image?.content)).toContain('data:image/png;base64,iVBORw0KGgo');
  },
  TIMEOUT_MS,
);

const takeovers: Record<string, ['approve' | 'deny', string, boolean]> = {
  'takeover-done': ['approve', 'user finished; continue', false],
  'takeover-cancel': ['deny', 'user cancelled', true],
};
for (const [model, [decision, output, isError]] of Object.entries(takeovers)) {
  test(
    `a takeover approval round trip (${decision}) posts and archives an inbox blocker`,
    async () => {
      const reason = `login on bank.example (${model})`;
      const threadId = await chatThread(model, [
        toolCall('t-1', 'browser_request_takeover', { reason }),
        { deltas: ['ok'] },
      ]);
      const stream = await send(threadId);
      const ask = await stream.until('approval-request');
      expect(ask).toMatchObject({ kind: 'takeover', reason, tool: 'browser_request_takeover', tier: 1 });
      const approvalId = String(ask.approvalId);

      expect(await inboxFor(approvalId)).toMatchObject({
        kind: 'approval',
        priority: 'blocker',
        title: `Needs you: ${reason}`,
      });
      const pending = await json<{ items: { id: string; kind: string; reason: string | null }[] }>(
        await request('/api/v1/approvals?status=pending'),
      );
      expect(pending.items.find((item) => item.id === approvalId)).toMatchObject({ kind: 'takeover', reason });

      await decide(approvalId, decision);
      const resolved = await stream.until('approval-resolved');
      expect(resolved.decision).toBe(decision === 'approve' ? 'approved' : 'denied');
      await stream.rest();

      const [result] = await toolResults(threadId);
      expect(result).toMatchObject({ name: 'browser_request_takeover', isError, output });
      expect(await inboxFor(approvalId)).toBeUndefined();
    },
    TIMEOUT_MS,
  );
}
