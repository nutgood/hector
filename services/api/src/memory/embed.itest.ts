import { afterAll, beforeAll, expect, test } from 'bun:test';
import { startMockModelServer } from '@hector/agent-core/test-mock-server';
import { eq, memoryChunks, providers } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';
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
