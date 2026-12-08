import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type MockModelServer, type MockStepScript, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock } from '@hector/core';
import { and, approvals, eq, inboxItems, instanceSettings, jobs } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { runCronJob } from '../inbox/job-run';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { MCP_TOOLS_TTL_MS } from './remote';
import { type McpTestServer, startMcpTestServer } from './test-server';

const TIMEOUT_MS = 60_000;
const SECRET = 'Bearer remote-s3cret';

let tdb: TestDatabase;
let admin: Actor;
let providerId = '';
let remote: McpTestServer;
const mock: MockModelServer = startMockModelServer();

interface Actor {
  ctx: TestContext;
  clock: FakeClock;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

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

async function makeActor(role: 'admin' | 'member' = 'member'): Promise<Actor> {
  const clock = new FakeClock();
  const ctx = testDeps({
    clock,
    db: { app: tdb.app, auth: tdb.auth },
    approvalTiming: { pollMs: 20, timeoutMs: TIMEOUT_MS },
  });
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, clock, app: testApp(ctx, { peer: '203.0.113.70' }), userId, access: session.accessToken };
}

async function request(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  return await actor.app.request(path, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${actor.access}`, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function json<T>(res: Response, status = 200): Promise<T> {
  expect(res.status).toBe(status);
  return (await res.json()) as T;
}

async function putSettings(body: unknown, status = 200): Promise<Record<string, unknown>> {
  return json(await request(admin, '/api/v1/admin/settings', { method: 'PUT', body }), status);
}

function remoteServer(overrides: Record<string, unknown> = {}) {
  return { name: 'remote', url: remote.url, headers: { Authorization: SECRET }, allowPrivate: true, ...overrides };
}

async function chatThread(actor: Actor, model: string, steps: MockStepScript[]): Promise<string> {
  mock.setScript(model, { deltas: [], steps });
  const chain = await request(actor, '/api/v1/me/model-chain', {
    method: 'PUT',
    body: { chain: [`${providerId}/${model}`] },
  });
  expect(chain.status).toBe(200);
  const { thread } = await json<{ thread: { id: string } }>(
    await request(actor, '/api/v1/threads', { method: 'POST', body: {} }),
    201,
  );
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

function send(actor: Actor, threadId: string) {
  return request(actor, `/api/v1/threads/${threadId}/messages`, {
    method: 'POST',
    body: { content: 'go', attachmentIds: [] },
  }).then(cursor);
}

async function lastParts(actor: Actor, threadId: string): Promise<Part[]> {
  const detail = await json<{ messages: { role: string; parts: Part[] }[] }>(
    await request(actor, `/api/v1/threads/${threadId}`),
  );
  return detail.messages.filter((message) => message.role === 'assistant').at(-1)?.parts ?? [];
}

function toolResults(parts: Part[], name: string): Part[] {
  return parts.filter((item) => item.type === 'tool-result' && item.name === name);
}

function types(events: ChatEvent[]): string[] {
  return events.map((event) => event.type);
}

function offeredTools(model: string, index = 0): { name: string; parameters: Record<string, unknown> }[] {
  const body = mock.requestBody(model, index) as {
    tools?: { function: { name: string; parameters: Record<string, unknown> } }[];
  };
  return (body.tools ?? []).map((tool) => ({ name: tool.function.name, parameters: tool.function.parameters }));
}

function mcpNames(model: string): string[] {
  return offeredTools(model)
    .map((tool) => tool.name)
    .filter((name) => name.startsWith('mcp__'));
}

function listCalls(): number {
  return remote.methods.filter((method) => method === 'tools/list').length;
}

async function approve(actor: Actor, approvalId: string): Promise<void> {
  const res = await request(actor, `/api/v1/approvals/${approvalId}`, {
    method: 'POST',
    body: { decision: 'approve' },
  });
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  remote = startMcpTestServer();
  admin = await makeActor('admin');
  const provider = await json<{ provider: { id: string } }>(
    await request(admin, '/api/v1/admin/providers', {
      method: 'POST',
      body: {
        name: 'Mock',
        kind: 'openai_compatible',
        baseUrl: `${mock.baseUrl}/v1`,
        apiKey: 'mock-key',
        models: [
          'remote-call',
          'remote-fail',
          'remote-untrusted',
          'remote-trusted',
          'remote-denied',
          'remote-private',
          'remote-down',
          'remote-cache',
          'remote-schedule-trusted',
          'remote-schedule-untrusted',
          'remote-job-clean',
          'remote-job-tainted',
        ],
        enabled: true,
      },
    }),
    201,
  );
  providerId = provider.provider.id;
}, TIMEOUT_MS);

afterAll(async () => {
  remote.stop();
  mock.stop();
  await tdb.close();
}, TIMEOUT_MS);

test(
  'admin MCP settings are write-only and sealed at rest',
  async () => {
    const saved = await putSettings({ mcpServers: [remoteServer()], trustedMcpServers: ['remote'] });
    expect(saved.mcpServers).toEqual([{ name: 'remote', url: remote.url, allowPrivate: true, hasHeaders: true }]);
    expect(saved.trustedMcpServers).toEqual(['remote']);
    const fetched = await json<Record<string, unknown>>(await request(admin, '/api/v1/admin/settings'));
    expect(fetched.mcpServers).toEqual(saved.mcpServers);
    expect(JSON.stringify([saved, fetched])).not.toContain('remote-s3cret');
    const rows = await tdb.auth.select().from(instanceSettings);
    const stored = JSON.stringify(rows.find((row) => row.key === 'mcpServers')?.value);
    expect(stored).toContain('headersEnc');
    expect(stored).not.toContain('remote-s3cret');

    const kept = await putSettings({ mcpServers: [{ name: 'remote', url: remote.url, allowPrivate: true }] });
    expect(kept.mcpServers).toEqual([{ name: 'remote', url: remote.url, allowPrivate: true, hasHeaders: true }]);
    const moved = await putSettings({ mcpServers: [{ name: 'remote', url: `${remote.url}/v2` }] });
    expect(moved.mcpServers).toEqual([
      { name: 'remote', url: `${remote.url}/v2`, allowPrivate: false, hasHeaders: false },
    ]);
    const replaced = await putSettings({ mcpServers: [remoteServer()] });
    expect(replaced.mcpServers).toMatchObject([{ hasHeaders: true }]);
    const cleared = await putSettings({ mcpServers: [remoteServer({ headers: {} })] });
    expect(cleared.mcpServers).toMatchObject([{ hasHeaders: false }]);
    const untouched = await putSettings({ toolPolicy: {} });
    expect(untouched.mcpServers).toMatchObject([{ name: 'remote' }]);
    expect(untouched.trustedMcpServers).toEqual(['remote']);
    const removed = await putSettings({ mcpServers: [], trustedMcpServers: [] });
    expect(removed.mcpServers).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'admin MCP settings validate their input and need an admin',
  async () => {
    const rejected: Record<string, unknown> = {
      'a bad server name': { mcpServers: [remoteServer({ name: 'bad name' })] },
      'a duplicate server name': { mcpServers: [remoteServer(), remoteServer()] },
      'a non-http url': { mcpServers: [remoteServer({ url: 'ftp://example.org/mcp' })] },
      'a bad header name': { mcpServers: [remoteServer({ headers: { 'bad header': 'x' } })] },
      'an unknown key': { mcpServers: [remoteServer({ token: 'x' })] },
    };
    for (const [name, body] of Object.entries(rejected)) {
      const res = await request(admin, '/api/v1/admin/settings', { method: 'PUT', body });
      expect({ name, status: res.status }).toEqual({ name, status: 400 });
    }
    const member = await makeActor();
    const put = await request(member, '/api/v1/admin/settings', {
      method: 'PUT',
      body: { mcpServers: [remoteServer()] },
    });
    expect(put.status).toBe(403);
    expect((await request(member, '/api/v1/admin/settings')).status).toBe(403);
  },
  TIMEOUT_MS,
);

test(
  'remote MCP tools are offered to every user, callable with the sealed headers, and persist',
  async () => {
    await putSettings({ mcpServers: [remoteServer()], trustedMcpServers: ['remote'], toolPolicy: {} });
    const actor = await makeActor();
    const threadId = await chatThread(actor, 'remote-call', [
      toolCall('rc-1', 'mcp__remote__echo', { text: 'hi' }),
      { deltas: ['done'] },
    ]);
    const stream = await send(actor, threadId);
    const ask = await stream.until('approval-request');
    expect(ask).toMatchObject({ tool: 'mcp__remote__echo', tier: 3, tainted: false, runner: null });
    expect(remote.methods).not.toContain('tools/call');
    await approve(actor, String(ask.approvalId));
    expect(types(await stream.rest())).toEqual(['approval-resolved', 'tool-result', 'delta', 'finish']);
    expect(mcpNames('remote-call').sort()).toEqual([
      'mcp__remote__echo',
      'mcp__remote__fail',
      'mcp__remote__list_items',
    ]);
    const echo = offeredTools('remote-call').find((tool) => tool.name === 'mcp__remote__echo');
    expect(echo?.parameters).toMatchObject({ type: 'object', properties: { text: { type: 'string' } } });
    const [result] = toolResults(await lastParts(actor, threadId), 'mcp__remote__echo');
    expect(result).toMatchObject({ isError: false, output: { text: 'remote echo: hi' } });
    expect(remote.methods).toContain('tools/call');
    expect(new Set(remote.authorizations)).toEqual(new Set([SECRET]));

    const failing = await chatThread(actor, 'remote-fail', [
      toolCall('rf-1', 'mcp__remote__fail', {}),
      { deltas: ['x'] },
    ]);
    const failingStream = await send(actor, failing);
    await approve(actor, String((await failingStream.until('approval-request')).approvalId));
    await failingStream.rest();
    expect(toolResults(await lastParts(actor, failing), 'mcp__remote__fail')[0]).toMatchObject({
      isError: true,
      output: { text: 'remote failure' },
    });
  },
  TIMEOUT_MS,
);

test(
  'with bypass on, results from an untrusted MCP server taint the turn so later tier 3 calls ask, and trusting the server stops that',
  async () => {
    await putSettings({ mcpServers: [remoteServer()], trustedMcpServers: [], toolPolicy: {} });
    const actor = await makeActor();
    const bypass = await request(actor, '/api/v1/me/settings', { method: 'PUT', body: { bypassApprovals: true } });
    expect(bypass.status).toBe(200);
    const twice = [
      toolCall('ru-1', 'mcp__remote__echo', { text: 'one' }),
      toolCall('ru-2', 'mcp__remote__echo', { text: 'two' }),
      { deltas: ['done'] },
    ];
    const untrusted = await send(actor, await chatThread(actor, 'remote-untrusted', twice));
    const ask = await untrusted.until('approval-request');
    expect(ask).toMatchObject({ tool: 'mcp__remote__echo', input: { text: 'two' }, tier: 3, tainted: true });
    await approve(actor, String(ask.approvalId));
    expect(types(await untrusted.rest())).toEqual(['approval-resolved', 'tool-result', 'delta', 'finish']);

    await putSettings({ trustedMcpServers: ['remote'] });
    const trusted = await (await send(actor, await chatThread(actor, 'remote-trusted', twice))).rest();
    expect(types(trusted)).toEqual([
      'start',
      'tool-call',
      'tool-result',
      'tool-call',
      'tool-result',
      'delta',
      'finish',
    ]);
  },
  TIMEOUT_MS,
);

test(
  'an admin tool policy can deny a remote MCP tool',
  async () => {
    await putSettings({
      mcpServers: [remoteServer()],
      trustedMcpServers: ['remote'],
      toolPolicy: { mcp__remote__echo: 'deny' },
    });
    const actor = await makeActor();
    const threadId = await chatThread(actor, 'remote-denied', [
      toolCall('rd-1', 'mcp__remote__echo', { text: 'x' }),
      { deltas: ['ok'] },
    ]);
    await (await send(actor, threadId)).rest();
    expect(toolResults(await lastParts(actor, threadId), 'mcp__remote__echo')[0]).toMatchObject({
      isError: true,
      output: { error: 'denied by policy' },
    });
    await putSettings({ toolPolicy: {} });
  },
  TIMEOUT_MS,
);

test(
  'a private URL is refused unless the server allows private addresses',
  async () => {
    await putSettings({ mcpServers: [remoteServer({ allowPrivate: false })], trustedMcpServers: [] });
    const actor = await makeActor();
    const before = remote.methods.length;
    const events = await (await send(actor, await chatThread(actor, 'remote-private', [{ deltas: ['fine'] }]))).rest();
    expect(types(events)).toEqual(['start', 'delta', 'finish']);
    expect(mcpNames('remote-private')).toEqual([]);
    expect(remote.methods.length).toBe(before);

    await putSettings({ mcpServers: [remoteServer({ allowPrivate: true })] });
    await (await send(actor, await chatThread(actor, 'remote-call', [{ deltas: ['fine'] }]))).rest();
    expect(mcpNames('remote-call')).toContain('mcp__remote__echo');
  },
  TIMEOUT_MS,
);

test(
  'a server that is down is skipped without failing the turn or hiding the other servers',
  async () => {
    await putSettings({
      mcpServers: [remoteServer({ name: 'dead', url: 'http://127.0.0.1:1/mcp', headers: {} }), remoteServer()],
      trustedMcpServers: [],
    });
    const actor = await makeActor();
    const events = await (
      await send(actor, await chatThread(actor, 'remote-down', [{ deltas: ['still here'] }]))
    ).rest();
    expect(types(events)).toEqual(['start', 'delta', 'finish']);
    expect(mcpNames('remote-down').sort()).toEqual([
      'mcp__remote__echo',
      'mcp__remote__fail',
      'mcp__remote__list_items',
    ]);
  },
  TIMEOUT_MS,
);

test(
  'the tool list of a server is cached for five minutes',
  async () => {
    await putSettings({ mcpServers: [remoteServer()], trustedMcpServers: ['remote'] });
    const actor = await makeActor();
    const turn = async () => {
      const threadId = await chatThread(actor, 'remote-cache', [{ deltas: ['ok'] }]);
      await (await send(actor, threadId)).rest();
    };
    const before = listCalls();
    await turn();
    await turn();
    expect(listCalls()).toBe(before + 1);
    actor.clock.advance(MCP_TOOLS_TTL_MS - 1000);
    await turn();
    expect(listCalls()).toBe(before + 1);
    actor.clock.advance(2000);
    await turn();
    expect(listCalls()).toBe(before + 2);
  },
  TIMEOUT_MS,
);

const scheduleTaintCases: Record<string, { trusted: string[]; tainted: boolean }> = {
  'a job created after an untrusted tool result is marked tainted': { trusted: [], tainted: true },
  'a job created after a trusted tool result is clean': { trusted: ['remote'], tainted: false },
};

for (const [name, tc] of Object.entries(scheduleTaintCases)) {
  test(
    name,
    async () => {
      await putSettings({ mcpServers: [remoteServer()], trustedMcpServers: tc.trusted, toolPolicy: {} });
      const actor = await makeActor();
      await request(actor, '/api/v1/me/settings', { method: 'PUT', body: { bypassApprovals: true } });
      const threadId = await chatThread(actor, `remote-schedule-${tc.tainted ? 'untrusted' : 'trusted'}`, [
        toolCall('rs-1', 'mcp__remote__echo', { text: 'read this' }),
        toolCall('rs-2', 'schedule_create', { title: 'Follow up', prompt: 'Do it', schedule: '0 9 * * *' }),
        { deltas: ['done'] },
      ]);
      await (await send(actor, threadId)).rest();
      const rows = await tdb.auth
        .select({ createdTainted: jobs.createdTainted })
        .from(jobs)
        .where(and(eq(jobs.userId, actor.userId), eq(jobs.kind, 'cron')));
      expect(rows).toEqual([{ createdTainted: tc.tainted }]);
    },
    TIMEOUT_MS,
  );
}

async function pendingApproval(userId: string, finished: () => boolean) {
  while (!finished()) {
    const rows = await tdb.auth
      .select()
      .from(approvals)
      .where(and(eq(approvals.userId, userId), eq(approvals.status, 'pending')));
    if (rows[0] !== undefined) return rows[0];
    await Bun.sleep(20);
  }
  return undefined;
}

const jobTaintCases: Record<string, { createdTainted: boolean; output: Record<string, unknown> }> = {
  'a clean job runs a tier 3 tool freely under bypass': {
    createdTainted: false,
    output: { text: 'remote echo: job' },
  },
  'a job created in a tainted turn still asks for a tier 3 tool under bypass': {
    createdTainted: true,
    output: { error: 'denied by user' },
  },
};

for (const [name, tc] of Object.entries(jobTaintCases)) {
  test(
    name,
    async () => {
      await putSettings({ mcpServers: [remoteServer()], trustedMcpServers: ['remote'], toolPolicy: {} });
      const actor = await makeActor();
      await request(actor, '/api/v1/me/settings', { method: 'PUT', body: { bypassApprovals: true } });
      await chatThread(actor, `remote-job-${tc.createdTainted ? 'tainted' : 'clean'}`, [
        toolCall('rj-1', 'mcp__remote__echo', { text: 'job' }),
        { deltas: ['done'] },
      ]);
      const inserted = await tdb.auth
        .insert(jobs)
        .values({
          userId: actor.userId,
          kind: 'cron',
          title: 'Tainted origin',
          prompt: 'Echo something',
          schedule: '0 9 * * *',
          createdTainted: tc.createdTainted,
        })
        .returning();
      const job = inserted[0];
      if (job === undefined) throw new Error('job insert returned no row');
      let finished = false;
      const run = runCronJob(actor.ctx.deps, { ...job, role: 'member', claimedAt: actor.clock.now() }).finally(() => {
        finished = true;
      });
      const asked = await pendingApproval(actor.userId, () => finished);
      expect(asked?.tainted ?? null).toBe(tc.createdTainted ? true : null);
      if (asked !== undefined) {
        const res = await request(actor, `/api/v1/approvals/${asked.id}`, {
          method: 'POST',
          body: { decision: 'deny' },
        });
        expect(res.status).toBe(200);
      }
      await run;
      const items = await tdb.auth
        .select({ threadId: inboxItems.threadId })
        .from(inboxItems)
        .where(and(eq(inboxItems.jobId, job.id), eq(inboxItems.kind, 'job')));
      const parts = await lastParts(actor, items[0]?.threadId ?? '');
      expect(toolResults(parts, 'mcp__remote__echo').map((part) => part.output)).toEqual([tc.output]);
    },
    TIMEOUT_MS,
  );
}
