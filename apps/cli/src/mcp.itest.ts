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
import { runRunner } from './runner/loop';

const TIMEOUT_MS = 60_000;
const FIXTURE = join(import.meta.dir, 'test-fixtures', 'mcp-server.ts');

let tdb: TestDatabase;
let broker: RunningBroker;
let root: string;
let workspace: string;
let runnerId = '';
let providerId = '';
let access = '';
let app: ReturnType<typeof testApp>;
let stopRunner: AbortController;
let runnerDone: Promise<void>;
const mock: MockModelServer = startMockModelServer();

interface ChatEvent {
  type: string;
  [key: string]: unknown;
}

interface Part {
  type: string;
  name?: string;
  output?: Record<string, unknown>;
  isError?: boolean;
}

async function eventually(check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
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
  const chain = await request('/api/v1/me/model-chain', {
    method: 'PUT',
    body: { chain: [`${providerId}/${model}`] },
  });
  expect(chain.status).toBe(200);
  const { thread } = await json<{ thread: { id: string } }>(
    await request('/api/v1/threads', { method: 'POST', body: {} }),
    201,
  );
  const patched = await request(`/api/v1/threads/${thread.id}`, {
    method: 'PATCH',
    body: { runnerId, cwd: workspace },
  });
  expect(patched.status).toBe(200);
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

async function approve(approvalId: string): Promise<void> {
  const res = await request(`/api/v1/approvals/${approvalId}`, { method: 'POST', body: { decision: 'approve' } });
  expect(res.status).toBe(200);
}

async function lastParts(threadId: string): Promise<Part[]> {
  const detail = await json<{ messages: { role: string; parts: Part[] }[] }>(
    await request(`/api/v1/threads/${threadId}`),
  );
  return detail.messages.filter((message) => message.role === 'assistant').at(-1)?.parts ?? [];
}

function types(events: ChatEvent[]): string[] {
  return events.map((event) => event.type);
}

function offeredToolNames(model: string): string[] {
  const body = mock.requestBody(model, 0) as { tools?: { function: { name: string } }[] };
  return (body.tools ?? []).map((tool) => tool.function.name);
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  root = await realpath(await mkdtemp(join(tmpdir(), 'hector-mcp-itest-')));
  const home = join(root, 'home');
  workspace = join(root, 'workspace');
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
  app = testApp(ctx, { peer: '203.0.113.70' });
  const userId = await seedUser(tdb.auth, { role: 'admin' });
  access = (await seedSession(tdb.auth, { userId, now: ctx.clock.now() })).accessToken;

  const provider = await json<{ provider: { id: string } }>(
    await request('/api/v1/admin/providers', {
      method: 'POST',
      body: {
        name: 'Mock',
        kind: 'openai_compatible',
        baseUrl: `${mock.baseUrl}/v1`,
        apiKey: 'mock-key',
        models: ['mcp-echo', 'mcp-fail', 'mcp-denied'],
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
    mcp: { fixture: { command: process.execPath, args: [FIXTURE] } },
    env: [],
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
    processEnv: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, LANG: 'C' },
    reconnect: { minMs: 50, maxMs: 200 },
  });
  await eventually(() => broker.online().includes(runnerId));
}, TIMEOUT_MS);

afterAll(async () => {
  stopRunner?.abort();
  await runnerDone?.catch(() => undefined);
  await broker.stop();
  mock.stop();
  await tdb.close();
  await rm(root, { recursive: true, force: true });
}, TIMEOUT_MS);

test(
  'the broker stores the MCP tools a runner reports in its hello',
  async () => {
    const rows = await tdb.auth.select().from(runners).where(eq(runners.id, runnerId));
    expect(rows[0]?.capabilities).toEqual(['shell', 'fs', 'mcp']);
    const servers = rows[0]?.mcpTools as { server: string; tools: { name: string; inputSchema: unknown }[] }[];
    expect(servers.map((entry) => entry.server)).toEqual(['fixture']);
    expect(servers[0]?.tools.map((tool) => tool.name)).toEqual(['echo', 'fail', 'env', 'crash', 'hang']);
    expect(servers[0]?.tools[0]?.inputSchema).toEqual({
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    });
  },
  TIMEOUT_MS,
);

test(
  'an MCP tool call on a personal runner asks for approval, then runs and persists its result',
  async () => {
    const threadId = await chatThread('mcp-echo', [
      toolCall('mc-1', 'mcp__fixture__echo', { text: 'hello' }),
      { deltas: ['done'] },
    ]);
    const stream = await send(threadId);
    const ask = await stream.until('approval-request');
    expect(ask).toMatchObject({
      tool: 'mcp__fixture__echo',
      input: { text: 'hello' },
      tier: 3,
      tainted: false,
      runner: { id: runnerId, name: 'Itest Mac', kind: 'personal' },
    });
    await approve(String(ask.approvalId));
    expect(types(await stream.rest())).toEqual(['approval-resolved', 'tool-result', 'delta', 'finish']);
    expect(offeredToolNames('mcp-echo')).toEqual(
      expect.arrayContaining([
        'shell_run',
        'mcp__fixture__echo',
        'mcp__fixture__fail',
        'mcp__fixture__env',
        'mcp__fixture__crash',
      ]),
    );
    const result = (await lastParts(threadId)).find((part) => part.type === 'tool-result');
    expect(result).toMatchObject({
      name: 'mcp__fixture__echo',
      isError: false,
      output: { text: 'echo: hello' },
    });
  },
  TIMEOUT_MS,
);

test(
  'a tool that reports isError comes back to the model as an error result',
  async () => {
    const threadId = await chatThread('mcp-fail', [toolCall('mf-1', 'mcp__fixture__fail', {}), { deltas: ['noted'] }]);
    const stream = await send(threadId);
    await approve(String((await stream.until('approval-request')).approvalId));
    await stream.rest();
    const result = (await lastParts(threadId)).find((part) => part.type === 'tool-result');
    expect(result).toMatchObject({
      name: 'mcp__fixture__fail',
      isError: true,
      output: { text: 'the fail tool always fails' },
    });
    expect(JSON.stringify(mock.requestBody('mcp-fail', 1))).toContain('the fail tool always fails');
  },
  TIMEOUT_MS,
);

test(
  'a denied MCP call never reaches the server',
  async () => {
    const threadId = await chatThread('mcp-denied', [
      toolCall('md-1', 'mcp__fixture__crash', {}),
      toolCall('md-2', 'mcp__fixture__echo', { text: 'after' }),
      { deltas: ['ok'] },
    ]);
    const stream = await send(threadId);
    const ask = await stream.until('approval-request');
    const denied = await request(`/api/v1/approvals/${String(ask.approvalId)}`, {
      method: 'POST',
      body: { decision: 'deny' },
    });
    expect(denied.status).toBe(200);
    const second = await stream.until('approval-request');
    expect(second).toMatchObject({ tool: 'mcp__fixture__echo' });
    await approve(String(second.approvalId));
    await stream.rest();
    const results = (await lastParts(threadId)).filter((part) => part.type === 'tool-result');
    expect(results[0]).toMatchObject({ isError: true, output: { error: 'denied by user' } });
    expect(results[1]).toMatchObject({ isError: false, output: { text: 'echo: after' } });
  },
  TIMEOUT_MS,
);
