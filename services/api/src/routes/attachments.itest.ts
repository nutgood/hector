import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';

const TEST_TIMEOUT_MS = 60_000;
const MIB = 1024 * 1024;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

interface Harness {
  ctx: TestContext;
  app: Hono<AppEnv>;
  userId: string;
  access: string;
}

async function makeActor(role: 'admin' | 'member'): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const app = testApp(ctx, { peer: '203.0.113.42' });
  const userId = await seedUser(tdb.auth, { role });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app, userId, access: session.accessToken };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function errorBody(res: Response): Promise<string> {
  const body = (await res.json()) as { error?: { code?: string } };
  return body.error?.code ?? '';
}

async function upload(actor: Harness, file: File): Promise<Response> {
  const form = new FormData();
  form.set('file', file);
  return actor.app.request('/api/v1/attachments', { method: 'POST', headers: bearer(actor.access), body: form });
}

async function uploadOk(
  actor: Harness,
  file: File,
): Promise<{ id: string; name: string; mediaType: string; size: number }> {
  const res = await upload(actor, file);
  expect(res.status).toBe(201);
  return ((await res.json()) as { attachment: { id: string; name: string; mediaType: string; size: number } })
    .attachment;
}

test(
  'an upload and download round trip returns the bytes with safe headers',
  async () => {
    const actor = await makeActor('member');
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const info = await uploadOk(actor, new File([bytes], 'naïve.png', { type: 'image/png' }));
    expect(info).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'naïve.png',
      mediaType: 'image/png',
      size: 8,
    });

    const res = await actor.app.request(`/api/v1/attachments/${info.id}`, { headers: bearer(actor.access) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''na%C3%AFve.png");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  },
  TEST_TIMEOUT_MS,
);

test(
  'text and PDF uploads are accepted, other media types get 400',
  async () => {
    const actor = await makeActor('member');
    const accepted = await uploadOk(actor, new File(['notes'], 'notes.txt', { type: 'text/plain' }));
    expect(accepted.mediaType).toBe('text/plain');
    const pdf = await uploadOk(actor, new File(['%PDF-1.4'], 'paper.pdf', { type: 'application/pdf' }));
    expect(pdf.mediaType).toBe('application/pdf');

    for (const mediaType of ['application/octet-stream', 'application/zip', '']) {
      const res = await upload(actor, new File([new Uint8Array([1])], 'blob', { type: mediaType }));
      expect([mediaType, res.status]).toEqual([mediaType, 400]);
      expect([mediaType, await errorBody(res)]).toEqual([mediaType, 'bad_request']);
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  'a file over 10 MiB gets 413 payload_too_large',
  async () => {
    const actor = await makeActor('member');
    const res = await upload(actor, new File([new Uint8Array(10 * MIB + 1)], 'big.png', { type: 'image/png' }));
    expect(res.status).toBe(413);
    expect(await errorBody(res)).toBe('payload_too_large');
  },
  TEST_TIMEOUT_MS,
);

test(
  'a multipart request without a file field gets 400',
  async () => {
    const actor = await makeActor('member');
    const form = new FormData();
    form.set('document', new File(['x'], 'note.txt', { type: 'text/plain' }));
    const res = await actor.app.request('/api/v1/attachments', {
      method: 'POST',
      headers: bearer(actor.access),
      body: form,
    });
    expect(res.status).toBe(400);
    expect(await errorBody(res)).toBe('bad_request');
  },
  TEST_TIMEOUT_MS,
);

test(
  'another user cannot download the attachment',
  async () => {
    const alice = await makeActor('member');
    const bob = await makeActor('member');
    const info = await uploadOk(alice, new File(['private data'], 'secret.txt', { type: 'text/plain' }));

    const stolen = await bob.app.request(`/api/v1/attachments/${info.id}`, { headers: bearer(bob.access) });
    expect(stolen.status).toBe(404);
    expect(await errorBody(stolen)).toBe('not_found');

    const mine = await alice.app.request(`/api/v1/attachments/${info.id}`, { headers: bearer(alice.access) });
    expect(mine.status).toBe(200);
    expect(await mine.text()).toBe('private data');
  },
  TEST_TIMEOUT_MS,
);
