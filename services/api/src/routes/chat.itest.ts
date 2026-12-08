import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type MockModelServer, startMockModelServer } from '@hector/agent-core/test-mock-server';
import { FakeClock } from '@hector/core';
import { eq, messages, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import { finalizeTurn, markTurnCrashed } from '../chat/engine';
import type { AppEnv } from '../http/env';
import { getFile, putFile } from '../memory/store';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';

const TEST_TIMEOUT_MS = 60_000;
const POLL_TIMEOUT_MS = 5_000;
const MOCK_MODELS = [
  'chat-model',
  'bad-model',
  'fallback-answer',
  'mid-error',
  'endless',
  'disconnect-model',
  'slow',
  'vision-model',
  'secret-401',
  'memory-write',
  'memory-read',
  'memory-limit',
  'memory-invalid',
  'memory-recall',
];

let tdb: TestDatabase;
const mock: MockModelServer = startMockModelServer();
let providerId = '';

interface Harness {
  ctx: TestContext;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(role: 'admin' | 'member'): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const app = testApp(ctx, { peer: '203.0.113.43' });
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app, userId, access: session.accessToken };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function jsonBearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

async function errorBody(res: Response): Promise<string> {
  const body = (await res.json()) as { error?: { code?: string } };
  return body.error?.code ?? '';
}

function modelRef(name: string): string {
  return `${providerId}/${name}`;
}

async function putChain(actor: Harness, chain: string[]): Promise<void> {
  const res = await actor.app.request('/api/v1/me/model-chain', {
    method: 'PUT',
    headers: jsonBearer(actor.access),
    body: JSON.stringify({ chain }),
  });
  expect(res.status).toBe(200);
}

async function createThreadOk(actor: Harness, body: Record<string, unknown> = {}): Promise<string> {
  const res = await actor.app.request('/api/v1/threads', {
    method: 'POST',
    headers: jsonBearer(actor.access),
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { thread: { id: string } }).thread.id;
}

async function createProviderOk(actor: Harness, body: Record<string, unknown>): Promise<string> {
  const res = await actor.app.request('/api/v1/admin/providers', {
    method: 'POST',
    headers: jsonBearer(actor.access),
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { provider: { id: string } }).provider.id;
}

async function patchProviderOk(actor: Harness, id: string, body: Record<string, unknown>): Promise<void> {
  const res = await actor.app.request(`/api/v1/admin/providers/${id}`, {
    method: 'PATCH',
    headers: jsonBearer(actor.access),
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  await res.body?.cancel();
}

async function insertAssistantStreaming(tdb: TestDatabase, userId: string, threadId: string): Promise<string> {
  return withUser(tdb.app, { userId, role: 'member' }, async (tx) => {
    const rows = await tx
      .insert(messages)
      .values({ threadId, userId, role: 'assistant', content: '', status: 'streaming' })
      .returning({ id: messages.id });
    const row = rows[0];
    if (row === undefined) {
      throw new Error('assistant insert returned no row');
    }
    return row.id;
  });
}

function memberAuth(actor: Harness): { userId: string; role: 'member'; deviceId: string; via: 'bearer' } {
  return { userId: actor.userId, role: 'member', deviceId: 'itest-device', via: 'bearer' };
}

interface MessageJson {
  id: string;
  role: string;
  content: string;
  attachments: unknown[];
  parts: { type: string; [key: string]: unknown }[];
  model: string | null;
  status: string;
  error: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
}

interface DetailJson {
  thread: { id: string; title: string; model: string | null };
  messages: MessageJson[];
}

async function getThread(actor: Harness, threadId: string): Promise<DetailJson> {
  const res = await actor.app.request(`/api/v1/threads/${threadId}`, { headers: bearer(actor.access) });
  expect(res.status).toBe(200);
  return (await res.json()) as DetailJson;
}

function lastAssistant(detail: DetailJson): MessageJson {
  const message = detail.messages.filter((item) => item.role === 'assistant').at(-1);
  if (message === undefined) {
    throw new Error('no assistant message yet');
  }
  return message;
}

async function pollThread(
  actor: Harness,
  threadId: string,
  done: (detail: DetailJson) => boolean,
  timeoutMs = POLL_TIMEOUT_MS,
): Promise<DetailJson> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const detail = await getThread(actor, threadId);
    if (done(detail)) {
      return detail;
    }
    if (Date.now() > deadline) {
      throw new Error('timed out waiting for the thread state');
    }
    await Bun.sleep(50);
  }
}

async function send(
  actor: Harness,
  threadId: string,
  body: { content?: string; attachmentIds?: string[] },
  signal?: AbortSignal,
): Promise<Response> {
  return actor.app.request(`/api/v1/threads/${threadId}/messages`, {
    method: 'POST',
    headers: jsonBearer(actor.access),
    body: JSON.stringify({ content: '', attachmentIds: [], ...body }),
    signal,
  });
}

async function cancel(actor: Harness, threadId: string): Promise<Response> {
  return actor.app.request(`/api/v1/threads/${threadId}/cancel`, {
    method: 'POST',
    headers: jsonBearer(actor.access),
  });
}

interface ChatEvent {
  type: string;
  text?: string;
  model?: string;
  message?: string;
  usage?: { inputTokens: number | null; outputTokens: number | null };
}

function parseEvents(text: string): ChatEvent[] {
  const events: ChatEvent[] = [];
  for (const block of text.split('\n\n')) {
    for (const line of block.split('\n')) {
      if (line.startsWith('data: ')) {
        events.push(JSON.parse(line.slice('data: '.length)) as ChatEvent);
      }
    }
  }
  return events;
}

async function readEvents(res: Response): Promise<ChatEvent[]> {
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  return parseEvents(await res.text());
}

interface StreamCursor {
  next(): Promise<ChatEvent | null>;
  cancel(): Promise<void>;
}

function streamCursor(res: Response): StreamCursor {
  const body = res.body;
  if (body === null) {
    throw new Error('missing response body');
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let ended = false;
  return {
    async next(): Promise<ChatEvent | null> {
      for (;;) {
        const boundary = buffer.indexOf('\n\n');
        if (boundary !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const line = block.split('\n').find((item) => item.startsWith('data: '));
          if (line !== undefined) {
            return JSON.parse(line.slice('data: '.length)) as ChatEvent;
          }
          continue;
        }
        if (ended) {
          return null;
        }
        const chunk = await reader.read();
        if (chunk.done === true) {
          ended = true;
        } else {
          buffer += decoder.decode(chunk.value, { stream: true });
        }
      }
    },
    async cancel(): Promise<void> {
      await reader.cancel().catch(() => undefined);
    },
  };
}

async function until(condition: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('condition timed out');
    }
    await Bun.sleep(20);
  }
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  const admin = await makeActor('admin');
  const res = await admin.app.request('/api/v1/admin/providers', {
    method: 'POST',
    headers: jsonBearer(admin.access),
    body: JSON.stringify({
      name: 'Mock',
      kind: 'openai_compatible',
      baseUrl: `${mock.baseUrl}/v1`,
      apiKey: 'mock-key',
      models: MOCK_MODELS,
      enabled: true,
    }),
  });
  expect(res.status).toBe(201);
  providerId = ((await res.json()) as { provider: { id: string } }).provider.id;
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  mock.stop();
  await tdb.close();
}, TEST_TIMEOUT_MS);

test(
  'a full turn streams events, persists the assistant message and sets the title',
  async () => {
    mock.setScript('chat-model', { deltas: ['Hel', 'lo the', 're'], usage: { input: 9, output: 4 } });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('chat-model')]);
    const threadId = await createThreadOk(actor);
    const content =
      'Hello Hector, this first message is long enough that the thread title has to be truncated at sixty characters';

    const res = await send(actor, threadId, { content });
    const events = await readEvents(res);
    expect(events.map((event) => event.type)).toEqual(['start', 'delta', 'delta', 'delta', 'finish']);
    expect(events[0]?.model).toBe(modelRef('chat-model'));
    expect(
      events
        .filter((event) => event.type === 'delta')
        .map((event) => event.text)
        .join(''),
    ).toBe('Hello there');
    expect(events.at(-1)?.model).toBe(modelRef('chat-model'));
    expect(events.at(-1)?.usage).toEqual({ inputTokens: 9, outputTokens: 4 });

    const detail = await getThread(actor, threadId);
    expect(detail.thread.title).toBe(content.trim().slice(0, 60));
    expect(detail.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    const user = detail.messages[0];
    expect(user?.status).toBe('complete');
    expect(user?.content).toBe(content);
    expect(user?.model).toBeNull();
    expect(user?.usage).toBeNull();
    const assistant = detail.messages[1];
    expect(assistant?.status).toBe('complete');
    expect(assistant?.content).toBe('Hello there');
    expect(assistant?.model).toBe(modelRef('chat-model'));
    expect(assistant?.usage).toEqual({ inputTokens: 9, outputTokens: 4 });
    expect(assistant?.error).toBeNull();
    expect(assistant?.attachments).toEqual([]);
  },
  TEST_TIMEOUT_MS,
);

test(
  'a failing first chain entry falls back and the second model is persisted',
  async () => {
    mock.setScript('bad-model', { deltas: [], status: 500 });
    mock.setScript('fallback-answer', { deltas: ['second wins'], usage: { input: 2, output: 1 } });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('bad-model'), modelRef('fallback-answer')]);
    const threadId = await createThreadOk(actor, { model: modelRef('bad-model') });

    const events = await readEvents(await send(actor, threadId, { content: 'go' }));
    expect(events.map((event) => event.type)).toEqual(['start', 'delta', 'finish']);
    expect(events[0]?.model).toBe(modelRef('fallback-answer'));

    const assistant = lastAssistant(await getThread(actor, threadId));
    expect(assistant.status).toBe('complete');
    expect(assistant.content).toBe('second wins');
    expect(assistant.model).toBe(modelRef('fallback-answer'));
    expect(mock.requestCount('bad-model')).toBe(1);
    expect(mock.requestCount('fallback-answer')).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'a mid-stream provider failure persists status error with the partial content',
  async () => {
    mock.setScript('mid-error', { deltas: ['partial ', 'gone'], errorAfter: 1, chunkDelayMs: 20 });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('mid-error')]);
    const threadId = await createThreadOk(actor);

    const events = await readEvents(await send(actor, threadId, { content: 'talk' }));
    expect(events.map((event) => event.type)).toEqual(['start', 'delta', 'error']);
    expect(events.at(-1)?.message ?? '').not.toBe('');

    const assistant = lastAssistant(await getThread(actor, threadId));
    expect(assistant.status).toBe('error');
    expect(assistant.content).toBe('partial ');
    expect(assistant.model).toBe(modelRef('mid-error'));
    expect(assistant.usage).toBeNull();
    expect(assistant.error ?? '').not.toBe('');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a crashed turn run logs the error and marks the assistant row error',
  async () => {
    const actor = await makeActor('member');
    const threadId = await createThreadOk(actor);
    const assistantId = await withUser(tdb.app, { userId: actor.userId, role: 'member' }, async (tx) => {
      const rows = await tx
        .insert(messages)
        .values({ threadId, userId: actor.userId, role: 'assistant', content: '', status: 'streaming' })
        .returning({ id: messages.id });
      const row = rows[0];
      if (row === undefined) {
        throw new Error('assistant insert returned no row');
      }
      return row.id;
    });

    await markTurnCrashed({
      deps: actor.ctx.deps,
      auth: { userId: actor.userId, role: 'member' },
      threadId,
      assistantId,
      err: new Error('database exploded'),
    });

    const assistant = lastAssistant(await getThread(actor, threadId));
    expect(assistant.status).toBe('error');
    expect(assistant.error).toBe('Internal error');
    expect(
      actor.ctx.logs.some((line) => line.includes('chat turn crashed') && line.includes('database exploded')),
    ).toBe(true);
  },
  TEST_TIMEOUT_MS,
);

test(
  'cancel stops the turn and persists status cancelled',
  async () => {
    mock.setScript('endless', { deltas: Array.from({ length: 80 }, (_unused, i) => `tick${i}`), chunkDelayMs: 40 });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('endless')]);
    const threadId = await createThreadOk(actor);

    const cursor = streamCursor(await send(actor, threadId, { content: 'stream forever' }));
    expect((await cursor.next())?.type).toBe('start');

    const cancelled = await cancel(actor, threadId);
    expect(cancelled.status).toBe(204);

    const assistant = lastAssistant(
      await pollThread(actor, threadId, (detail) => lastAssistant(detail).status === 'cancelled'),
    );
    expect(assistant.status).toBe('cancelled');
    await cursor.cancel();

    const idle = await cancel(actor, await createThreadOk(actor));
    expect(idle.status).toBe(204);
  },
  TEST_TIMEOUT_MS,
);

test(
  'a client disconnect does not abort the turn, which still completes',
  async () => {
    mock.setScript('disconnect-model', { deltas: ['one ', 'two ', 'three'], chunkDelayMs: 150 });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('disconnect-model')]);
    const threadId = await createThreadOk(actor);

    const controller = new AbortController();
    const res = await send(actor, threadId, { content: 'stay alive' }, controller.signal);
    const cursor = streamCursor(res);
    expect((await cursor.next())?.type).toBe('start');
    controller.abort();
    await cursor.cancel();

    const detail = await pollThread(actor, threadId, (item) => lastAssistant(item).status === 'complete');
    expect(lastAssistant(detail).content).toBe('one two three');
    expect(lastAssistant(detail).model).toBe(modelRef('disconnect-model'));
  },
  TEST_TIMEOUT_MS,
);

test(
  'a new user with no chain gets a streamed answer from the implicit default',
  async () => {
    mock.setScript('chat-model', { deltas: ['auto ', 'answer'], usage: { input: 3, output: 2 } });
    const actor = await makeActor('member');
    const threadId = await createThreadOk(actor);

    const events = await readEvents(await send(actor, threadId, { content: 'hello' }));
    expect(events.map((event) => event.type)).toEqual(['start', 'delta', 'delta', 'finish']);
    expect(events[0]?.model).toBe(modelRef('chat-model'));
    expect(
      events
        .filter((event) => event.type === 'delta')
        .map((event) => event.text)
        .join(''),
    ).toBe('auto answer');

    const assistant = lastAssistant(await getThread(actor, threadId));
    expect(assistant.status).toBe('complete');
    expect(assistant.content).toBe('auto answer');
    expect(assistant.model).toBe(modelRef('chat-model'));
  },
  TEST_TIMEOUT_MS,
);

test(
  'a third concurrent turn for the same user gets 429 rate_limited',
  async () => {
    mock.setScript('slow', { deltas: Array.from({ length: 20 }, () => 'x'), chunkDelayMs: 80 });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('slow')]);
    const first = await createThreadOk(actor);
    const second = await createThreadOk(actor);
    const third = await createThreadOk(actor);

    const res1 = await send(actor, first, { content: 'a' });
    const res2 = await send(actor, second, { content: 'b' });
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    await until(() => mock.requestCount('slow') >= 2);

    const blocked = await send(actor, third, { content: 'c' });
    expect(blocked.status).toBe(429);
    expect(await errorBody(blocked)).toBe('rate_limited');
    expect((await getThread(actor, third)).messages).toEqual([]);

    await readEvents(res1);
    await readEvents(res2);
    for (const threadId of [first, second]) {
      const assistant = lastAssistant(await getThread(actor, threadId));
      expect(assistant.status).toBe('complete');
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'an image attachment reaches the provider request',
  async () => {
    mock.setScript('vision-model', { deltas: ['seen'] });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('vision-model')]);
    const threadId = await createThreadOk(actor);

    const form = new FormData();
    form.set('file', new File([Uint8Array.from([1, 2, 3])], 'shot.png', { type: 'image/png' }));
    const uploaded = await actor.app.request('/api/v1/attachments', {
      method: 'POST',
      headers: bearer(actor.access),
      body: form,
    });
    expect(uploaded.status).toBe(201);
    const attachment = (
      (await uploaded.json()) as {
        attachment: { id: string; name: string; mediaType: string; size: number };
      }
    ).attachment;
    expect(attachment).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'shot.png',
      mediaType: 'image/png',
      size: 3,
    });

    const events = await readEvents(await send(actor, threadId, { content: 'look', attachmentIds: [attachment.id] }));
    expect(events.at(-1)?.type).toBe('finish');

    const user = (await getThread(actor, threadId)).messages[0];
    expect(user?.attachments).toEqual([attachment]);

    const wire = mock.requestBody('vision-model', 0).messages as { role: string; content: unknown }[];
    const last = wire.at(-1);
    expect(last?.role).toBe('user');
    const parts = last?.content as { type: string; text?: string; image_url?: { url: string } }[];
    expect(parts[0]).toEqual({ type: 'text', text: 'look' });
    expect(parts[1]?.image_url?.url).toBe('data:image/png;base64,AQID');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a provider error only ever shows the fixed message in events, the row and the logs',
  async () => {
    mock.setScript('secret-401', { deltas: [], status: 401, errorBody: 'invalid api key sk-secret-123' });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('secret-401')]);
    const threadId = await createThreadOk(actor);

    const events = await readEvents(await send(actor, threadId, { content: 'go' }));
    expect(events).toEqual([{ type: 'error', message: 'The model provider returned an error' }]);

    const assistant = lastAssistant(await getThread(actor, threadId));
    expect(assistant.status).toBe('error');
    expect(assistant.error).toBe('The model provider returned an error');
    expect(actor.ctx.logs.join('\n')).not.toContain('sk-secret-123');
    expect(actor.ctx.logs.some((line) => line.includes('chat provider error'))).toBe(true);
  },
  TEST_TIMEOUT_MS,
);

test(
  'a disabled provider in the chain is skipped',
  async () => {
    mock.setScript('p2-model', { deltas: [], status: 500, errorBody: 'p2 must not be called' });
    mock.setScript('chat-model', { deltas: ['after skip'], usage: { input: 1, output: 1 } });
    const admin = await makeActor('admin');
    const secondId = await createProviderOk(admin, {
      name: 'Second',
      kind: 'openai_compatible',
      baseUrl: `${mock.baseUrl}/v1`,
      apiKey: 'second-key',
      models: ['p2-model'],
      enabled: true,
    });
    const actor = await makeActor('member');
    await putChain(actor, [`${secondId}/p2-model`, modelRef('chat-model')]);
    await patchProviderOk(admin, secondId, { enabled: false });

    const threadId = await createThreadOk(actor);
    const events = await readEvents(await send(actor, threadId, { content: 'go' }));
    expect(events[0]?.model).toBe(modelRef('chat-model'));
    expect(events.at(-1)?.type).toBe('finish');
    expect(mock.requestCount('p2-model')).toBe(0);

    const assistant = lastAssistant(await getThread(actor, threadId));
    expect(assistant.status).toBe('complete');
    expect(assistant.content).toBe('after skip');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a model removed from its provider is skipped',
  async () => {
    mock.setScript('doomed-model', { deltas: [], status: 500, errorBody: 'doomed must not be called' });
    mock.setScript('kept-model', { deltas: ['kept wins'], usage: { input: 2, output: 1 } });
    const admin = await makeActor('admin');
    const thirdId = await createProviderOk(admin, {
      name: 'Third',
      kind: 'openai_compatible',
      baseUrl: `${mock.baseUrl}/v1`,
      apiKey: 'third-key',
      models: ['doomed-model', 'kept-model'],
      enabled: true,
    });
    const actor = await makeActor('member');
    await putChain(actor, [`${thirdId}/doomed-model`, `${thirdId}/kept-model`]);
    await patchProviderOk(admin, thirdId, { models: ['kept-model'] });

    const threadId = await createThreadOk(actor);
    const events = await readEvents(await send(actor, threadId, { content: 'go' }));
    expect(events.map((event) => event.type)).toEqual(['start', 'delta', 'finish']);
    expect(events[0]?.model).toBe(`${thirdId}/kept-model`);
    expect(mock.requestCount('doomed-model')).toBe(0);
  },
  TEST_TIMEOUT_MS,
);

test(
  'a chain whose entries are all filtered out falls back to the implicit default',
  async () => {
    mock.setScript('chat-model', { deltas: ['after removal'], usage: { input: 1, output: 1 } });
    const admin = await makeActor('admin');
    const fourthId = await createProviderOk(admin, {
      name: 'Fourth',
      kind: 'openai_compatible',
      baseUrl: `${mock.baseUrl}/v1`,
      apiKey: 'fourth-key',
      models: ['solo-model'],
      enabled: true,
    });
    const actor = await makeActor('member');
    await putChain(actor, [`${fourthId}/solo-model`]);
    await patchProviderOk(admin, fourthId, { enabled: false });

    const threadId = await createThreadOk(actor);
    const events = await readEvents(await send(actor, threadId, { content: 'hello' }));
    expect(events[0]?.model).toBe(modelRef('chat-model'));
    expect(events.at(-1)?.type).toBe('finish');

    const assistant = lastAssistant(await getThread(actor, threadId));
    expect(assistant.status).toBe('complete');
    expect(assistant.content).toBe('after removal');
  },
  TEST_TIMEOUT_MS,
);

test(
  'the terminal write survives one failed attempt',
  async () => {
    const actor = await makeActor('member');
    const threadId = await createThreadOk(actor);
    const assistantId = await insertAssistantStreaming(tdb, actor.userId, threadId);

    let attempts = 0;
    await finalizeTurn(
      actor.ctx.deps,
      memberAuth(actor),
      { threadId, assistantId, setTitle: null },
      { content: 'retried', model: modelRef('chat-model'), usage: null, status: 'complete', error: null },
      async (deps, auth, args, outcome) => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('transient write failure');
        }
        await withUser(deps.db.app, { userId: auth.userId, role: auth.role }, (tx) =>
          tx
            .update(messages)
            .set({ content: outcome.content, status: outcome.status })
            .where(eq(messages.id, args.assistantId)),
        );
      },
    );

    expect(attempts).toBe(2);
    expect(actor.ctx.logs.some((line) => line.includes('chat terminal write retry'))).toBe(true);
    const assistant = lastAssistant(await getThread(actor, threadId));
    expect(assistant.status).toBe('complete');
    expect(assistant.content).toBe('retried');
  },
  TEST_TIMEOUT_MS,
);

test(
  'memory write streams and persists tool history for the next turn',
  async () => {
    mock.setScript('memory-write', {
      deltas: [],
      steps: [
        {
          toolCalls: [
            {
              id: 'write-1',
              name: 'memory_write',
              args: ['{"scope":"personal","path":"personal/preferences.md","content":"likes tea","mode":"replace"}'],
            },
          ],
        },
        { deltas: ['Saved.'] },
        { deltas: ['Again.'] },
      ],
    });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('memory-write')]);
    const threadId = await createThreadOk(actor);
    const events = await readEvents(await send(actor, threadId, { content: 'Remember this' }));
    expect(events.map((event) => event.type)).toEqual(['start', 'tool-call', 'tool-result', 'delta', 'finish']);
    const file = await withUser(tdb.app, memberAuth(actor), (tx) =>
      getFile(tx, { scope: 'personal', path: 'personal/preferences.md', userId: actor.userId }, actor.ctx.clock.now()),
    );
    expect(file.content).toBe('likes tea');
    expect(file.updatedVia).toBe('agent');
    expect(lastAssistant(await getThread(actor, threadId)).parts.map((part) => part.type)).toEqual([
      'tool-call',
      'tool-result',
      'text',
    ]);
    await readEvents(await send(actor, threadId, { content: 'What now?' }));
    const wire = mock.requestBody('memory-write', 2).messages as { role: string; tool_calls?: unknown[] }[];
    expect(wire.some((message) => message.role === 'assistant' && message.tool_calls?.length)).toBe(true);
    expect(wire.some((message) => message.role === 'tool')).toBe(true);
  },
  TEST_TIMEOUT_MS,
);

test(
  'memory read cannot see another user personal file',
  async () => {
    const owner = await makeActor('member');
    await withUser(tdb.app, memberAuth(owner), (tx) =>
      putFile(tx, {
        scope: 'personal',
        path: 'secret.md',
        content: 'private',
        baseVersion: 0,
        userId: owner.userId,
        via: 'user',
        now: owner.ctx.clock.now(),
      }),
    );
    mock.setScript('memory-read', {
      deltas: [],
      steps: [
        { toolCalls: [{ id: 'read-1', name: 'memory_read', args: ['{"scope":"personal","path":"secret.md"}'] }] },
        { deltas: ['Not found.'] },
      ],
    });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('memory-read')]);
    const threadId = await createThreadOk(actor);
    await readEvents(await send(actor, threadId, { content: 'Read secret' }));
    const result = lastAssistant(await getThread(actor, threadId)).parts.find((part) => part.type === 'tool-result');
    expect(result?.output).toEqual({ error: 'not_found' });
    expect(result?.isError).toBe(true);
  },
  TEST_TIMEOUT_MS,
);

test(
  'tool step limit completes with a note',
  async () => {
    mock.setScript('memory-limit', {
      deltas: [],
      steps: [{ toolCalls: [{ id: 'limit-1', name: 'memory_list', args: ['{}'] }] }],
    });
    const actor = await makeActor('member');
    actor.ctx.config.maxToolSteps = 1;
    await putChain(actor, [modelRef('memory-limit')]);
    const threadId = await createThreadOk(actor);
    const events = await readEvents(await send(actor, threadId, { content: 'List' }));
    expect(events.at(-1)?.type).toBe('finish');
    const message = lastAssistant(await getThread(actor, threadId));
    expect(message.status).toBe('complete');
    expect(message.content).toBe('Stopped after 1 tool steps. Say "continue" to keep going.');
  },
  TEST_TIMEOUT_MS,
);

test(
  'invalid tool input is returned to the model and the loop continues',
  async () => {
    mock.setScript('memory-invalid', {
      deltas: [],
      steps: [
        { toolCalls: [{ id: 'invalid-1', name: 'memory_read', args: ['{"scope":"invalid","path":"a.md"}'] }] },
        { deltas: ['Corrected.'] },
      ],
    });
    const actor = await makeActor('member');
    await putChain(actor, [modelRef('memory-invalid')]);
    const threadId = await createThreadOk(actor);
    await readEvents(await send(actor, threadId, { content: 'Read' }));
    const message = lastAssistant(await getThread(actor, threadId));
    expect(message.content).toBe('Corrected.');
    expect(message.parts.find((part) => part.type === 'tool-result')?.isError).toBe(true);
    expect(mock.requestCount('memory-invalid')).toBe(2);
  },
  TEST_TIMEOUT_MS,
);

test(
  'recall includes always loaded files and relevant chunks',
  async () => {
    mock.setScript('memory-recall', { deltas: ['Done'] });
    const actor = await makeActor('member');
    await withUser(tdb.app, memberAuth(actor), async (tx) => {
      await putFile(tx, {
        scope: 'personal',
        path: 'about.md',
        content: 'My name is Ada',
        baseVersion: 0,
        userId: actor.userId,
        via: 'user',
        now: actor.ctx.clock.now(),
      });
      await putFile(tx, {
        scope: 'personal',
        path: 'notes.md',
        content: 'Aardvark favorite animal',
        baseVersion: 0,
        userId: actor.userId,
        via: 'user',
        now: actor.ctx.clock.now(),
      });
    });
    await putChain(actor, [modelRef('memory-recall')]);
    const threadId = await createThreadOk(actor);
    await readEvents(await send(actor, threadId, { content: 'aardvark' }));
    const wire = JSON.stringify(mock.requestBody('memory-recall', 0).messages);
    expect(wire).toContain('My name is Ada');
    expect(wire).toContain('Aardvark favorite animal');
  },
  TEST_TIMEOUT_MS,
);

test(
  'the system prompt sent to the provider indexes personal skills',
  async () => {
    mock.setScript('memory-recall', { deltas: ['Done'] });
    const actor = await makeActor('member');
    await withUser(tdb.app, memberAuth(actor), (tx) =>
      putFile(tx, {
        scope: 'personal',
        path: 'skills/tea.md',
        content: '\nBrew green tea at 80 degrees\nthen steep for two minutes',
        baseVersion: 0,
        userId: actor.userId,
        via: 'user',
        now: actor.ctx.clock.now(),
      }),
    );
    await putChain(actor, [modelRef('memory-recall')]);
    const threadId = await createThreadOk(actor);
    const before = mock.requestCount('memory-recall');
    await readEvents(await send(actor, threadId, { content: 'hello' }));
    const wire = JSON.stringify(mock.requestBody('memory-recall', before).messages);
    expect(wire).toContain('## Skills');
    expect(wire).toContain('[personal/skills/tea.md] Brew green tea at 80 degrees');
    expect(wire).not.toContain('then steep for two minutes');
  },
  TEST_TIMEOUT_MS,
);
