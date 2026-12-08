import { afterAll, beforeAll, expect, test } from 'bun:test';
import { startMockModelServer } from '@hector/agent-core/test-mock-server';
import { eq, memoryChunks, providers } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { buildSystemPrompt } from '../chat/recall';
import { testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
import { memoryTools } from '../tools/memory';
import { sweepEmbeddings } from './embed-sweep';

let db: TestDatabase;
const mock = startMockModelServer();
beforeAll(async () => {
  db = await createTestDatabase();
}, 60_000);
afterAll(async () => {
  mock.stop();
  await db.close();
}, 60_000);

test('settings, write embeddings, semantic search and model backfill', async () => {
  const ctx = testDeps({ db: { app: db.app, auth: db.auth } });
  const app = testApp(ctx);
  const admin = await seedUser(db.auth, { role: 'admin', displayName: 'Admin' });
  const member = await seedUser(db.auth, { role: 'member', displayName: 'Member' });
  const adminToken = (await seedSession(db.auth, { userId: admin, now: ctx.clock.now() })).accessToken;
  const memberToken = (await seedSession(db.auth, { userId: member, now: ctx.clock.now() })).accessToken;
  const headers = (token: string) => ({ Authorization: `Bearer ${token}`, 'content-type': 'application/json' });
  const request = (token: string, model: string | null) =>
    app.request('/api/v1/admin/settings', {
      method: 'PUT',
      headers: headers(token),
      body: JSON.stringify({ embeddingModel: model }),
    });
  const [provider] = await db.auth
    .insert(providers)
    .values({
      name: 'Mock',
      kind: 'openai_compatible',
      baseUrl: `${mock.baseUrl}/v1`,
      models: ['one', 'two'],
      enabled: true,
    })
    .returning();
  const [anthropic] = await db.auth
    .insert(providers)
    .values({ name: 'Anthropic', kind: 'anthropic', models: ['bad'], enabled: true })
    .returning();
  if (!provider || !anthropic) throw new Error('Missing provider');
  expect((await request(memberToken, null)).status).toBe(403);
  expect((await request(adminToken, `${anthropic.id}/bad`)).status).toBe(400);
  expect((await request(adminToken, `${provider.id}/one`)).status).toBe(200);
  mock.setEmbeddings('one', { lunar: [1, 0], celestial: [1, 0] });
  const written = await app.request('/api/v1/memory/files/personal/note.md', {
    method: 'PUT',
    headers: headers(memberToken),
    body: JSON.stringify({ content: 'lunar', baseVersion: 0 }),
  });
  expect(written.status).toBe(200);
  let chunks = await db.auth.select().from(memoryChunks);
  expect(chunks[0]?.embeddingModel).toBe(`${provider.id}/one`);
  const response = await app.request('/api/v1/memory/search?q=celestial', { headers: headers(memberToken) });
  expect(response.status).toBe(200);
  expect(((await response.json()) as { items: { path: string }[] }).items.map((item) => item.path)).toContain(
    'note.md',
  );
  expect((await request(adminToken, `${provider.id}/two`)).status).toBe(200);
  chunks = await db.auth
    .select()
    .from(memoryChunks)
    .where(eq(memoryChunks.id, chunks[0]?.id ?? ''));
  expect(chunks[0]?.embedding).toBeNull();
  await sweepEmbeddings(ctx.deps);
  chunks = await db.auth.select().from(memoryChunks);
  expect(chunks[0]?.embeddingModel).toBe(`${provider.id}/two`);
}, 60_000);

test('agent writes are embedded and recall falls back when embeddings fail', async () => {
  const ctx = testDeps({ db: { app: db.app, auth: db.auth } });
  const app = testApp(ctx);
  const admin = await seedUser(db.auth, { role: 'admin' });
  const userId = await seedUser(db.auth, { role: 'member' });
  const token = (await seedSession(db.auth, { userId: admin, now: ctx.clock.now() })).accessToken;
  const [provider] = await db.auth
    .insert(providers)
    .values({
      name: 'Recall mock',
      kind: 'openai_compatible',
      baseUrl: `${mock.baseUrl}/v1`,
      models: ['recall'],
      enabled: true,
    })
    .returning();
  if (!provider) throw new Error('Missing provider');
  const model = `${provider.id}/recall`;
  const settings = await app.request('/api/v1/admin/settings', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ embeddingModel: model }),
  });
  expect(settings.status).toBe(200);
  mock.setEmbeddings('recall', { lunar: [1, 0], celestial: [1, 0] });
  const auth = { userId, role: 'member' as const, deviceId: 'itest-device', via: 'bearer' as const };
  const tool = memoryTools.find((item) => item.spec.name === 'memory_write');
  if (!tool) throw new Error('Missing memory tool');
  const result = await tool.execute(
    {
      deps: ctx.deps,
      auth,
      callId: 'call-1',
      threadId: '00000000-0000-4000-8000-000000000001',
      messageId: '00000000-0000-4000-8000-000000000002',
      tainted: false,
      background: null,
      signal: new AbortController().signal,
      emit: () => undefined,
      secretsChanged: () => undefined,
    },
    {
      scope: 'personal',
      path: 'moon.md',
      content: 'lunar',
      mode: 'replace',
    },
  );
  expect(result.isError).toBe(false);
  const chunks = await db.auth.select().from(memoryChunks).where(eq(memoryChunks.embeddingModel, model));
  expect(chunks.some((chunk) => chunk.text === 'lunar' && chunk.embedding !== null)).toBe(true);
  expect(await buildSystemPrompt(ctx.deps, auth, 'celestial')).toContain('[personal/moon.md]\nlunar');
  await db.auth.update(providers).set({ baseUrl: 'http://127.0.0.1:1/v1' }).where(eq(providers.id, provider.id));
  expect(await buildSystemPrompt(ctx.deps, auth, 'lunar')).toContain('[personal/moon.md]\nlunar');
  expect(ctx.logs.some((line) => line.includes('query embedding failed'))).toBe(true);
}, 60_000);

test('the memory_search tool embeds its query and falls back to full-text search on failure', async () => {
  const ctx = testDeps({ db: { app: db.app, auth: db.auth } });
  const app = testApp(ctx);
  const admin = await seedUser(db.auth, { role: 'admin', displayName: 'SearchAdmin' });
  const userId = await seedUser(db.auth, { role: 'member' });
  const adminToken = (await seedSession(db.auth, { userId: admin, now: ctx.clock.now() })).accessToken;
  const [provider] = await db.auth
    .insert(providers)
    .values({
      name: 'Search mock',
      kind: 'openai_compatible',
      baseUrl: `${mock.baseUrl}/v1`,
      models: ['search'],
      enabled: true,
    })
    .returning();
  if (!provider) throw new Error('Missing provider');
  const settings = await app.request('/api/v1/admin/settings', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ embeddingModel: `${provider.id}/search` }),
  });
  expect(settings.status).toBe(200);
  mock.setEmbeddings('search', { kayaking: [0, 1], paddling: [0, 1] });
  const auth = { userId, role: 'member' as const, deviceId: 'itest-device', via: 'bearer' as const };
  const context = {
    deps: ctx.deps,
    auth,
    callId: 'call-1',
    threadId: '00000000-0000-4000-8000-000000000001',
    messageId: '00000000-0000-4000-8000-000000000002',
    tainted: false,
    background: null,
    signal: new AbortController().signal,
    emit: () => undefined,
    secretsChanged: () => undefined,
  };
  const writeTool = memoryTools.find((item) => item.spec.name === 'memory_write');
  const searchTool = memoryTools.find((item) => item.spec.name === 'memory_search');
  if (!writeTool || !searchTool) throw new Error('Missing memory tool');
  expect(
    (await writeTool.execute(context, { scope: 'personal', path: 'trip.md', content: 'kayaking', mode: 'replace' }))
      .isError,
  ).toBe(false);
  const semantic = await searchTool.execute(context, { query: 'paddling' });
  expect(semantic.isError).toBe(false);
  expect((semantic.output as { path: string }[]).map((item) => item.path)).toContain('trip.md');
  await db.auth.update(providers).set({ baseUrl: 'http://127.0.0.1:1/v1' }).where(eq(providers.id, provider.id));
  const fallback = await searchTool.execute(context, { query: 'kayaking' });
  expect(fallback.isError).toBe(false);
  expect((fallback.output as { path: string }[]).map((item) => item.path)).toContain('trip.md');
  expect(ctx.logs.some((line) => line.includes('query embedding failed'))).toBe(true);
}, 60_000);
