import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeClock } from '@hector/core';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { Hono } from 'hono';
import type { AppEnv } from '../http/env';
import { type TestContext, testApp, testDeps } from '../test-helpers';
import { seedSession, seedUser } from '../test-seed';

const TEST_TIMEOUT_MS = 60_000;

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

async function makeActor(name: string): Promise<Harness> {
  const clock = new FakeClock();
  const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
  const app = testApp(ctx, { peer: '203.0.113.41' });
  const userId = await seedUser(tdb.auth, { role: 'member', displayName: name });
  const session = await seedSession(tdb.auth, { userId, now: clock.now() });
  return { ctx, app, userId, access: session.accessToken };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function jsonBearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

async function errorBody(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json()) as { error?: { code?: string; message?: string } };
  return { code: body.error?.code ?? '', message: body.error?.message ?? '' };
}

interface FileJson {
  scope: string;
  path: string;
  content: string;
  version: number;
  updatedAt: string;
  updatedVia: string;
}

async function getFile(actor: Harness, scope: string, path: string): Promise<Response> {
  return actor.app.request(`/api/v1/memory/files/${scope}/${path}`, { headers: bearer(actor.access) });
}

async function getFileOk(actor: Harness, scope: string, path: string): Promise<FileJson> {
  const res = await getFile(actor, scope, path);
  expect(res.status).toBe(200);
  return ((await res.json()) as { file: FileJson }).file;
}

async function putFile(actor: Harness, scope: string, path: string, body: Record<string, unknown>): Promise<Response> {
  return actor.app.request(`/api/v1/memory/files/${scope}/${path}`, {
    method: 'PUT',
    headers: jsonBearer(actor.access),
    body: JSON.stringify(body),
  });
}

async function putFileOk(actor: Harness, scope: string, path: string, content: string, baseVersion: number) {
  const res = await putFile(actor, scope, path, { content, baseVersion });
  expect(res.status).toBe(200);
  return ((await res.json()) as { file: FileJson }).file;
}

function parseTar(bytes: Uint8Array): Map<string, string> {
  const decoder = new TextDecoder();
  const entries = new Map<string, string>();
  let offset = 0;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header[0] === 0) {
      break;
    }
    const name = decoder.decode(header.subarray(0, 100)).split('\0')[0] ?? '';
    const size = parseInt(decoder.decode(header.subarray(124, 136)).trim(), 8);
    entries.set(name, decoder.decode(bytes.subarray(offset + 512, offset + 512 + size)));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

describe('memory files api', () => {
  test(
    'standard files are lazily created, others are 404',
    async () => {
      const alice = await makeActor('Alice');
      const about = await getFileOk(alice, 'personal', 'about.md');
      expect(about.version).toBe(1);
      expect(about.content.startsWith('# About')).toBe(true);
      expect(about.updatedVia).toBe('user');
      const household = await getFileOk(alice, 'household', 'about.md');
      expect(household.content.startsWith('# Household')).toBe(true);
      const missing = await getFile(alice, 'personal', 'nope.md');
      expect(missing.status).toBe(404);
      expect((await errorBody(missing)).code).toBe('not_found');
      const listed = await alice.app.request('/api/v1/memory/files', { headers: bearer(alice.access) });
      expect(listed.status).toBe(200);
      const items = ((await listed.json()) as { items: { scope: string; path: string }[] }).items;
      expect(items.map((item) => `${item.scope}/${item.path}`)).toEqual(['household/about.md', 'personal/about.md']);
      const personalOnly = await alice.app.request('/api/v1/memory/files?scope=personal', {
        headers: bearer(alice.access),
      });
      const personalItems = ((await personalOnly.json()) as { items: { path: string }[] }).items;
      expect(personalItems.map((item) => item.path)).toEqual(['about.md']);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a put, then a get, then version 2 with history and single-version reads',
    async () => {
      const alice = await makeActor('Alice');
      const created = await putFileOk(alice, 'personal', 'notes.md', '# Notes\nfirst version', 0);
      expect(created.version).toBe(1);
      const fetched = await getFileOk(alice, 'personal', 'notes.md');
      expect(fetched.content).toBe('# Notes\nfirst version');
      const second = await putFileOk(alice, 'personal', 'notes.md', '# Notes\nsecond version', 1);
      expect(second.version).toBe(2);
      const versions = await alice.app.request('/api/v1/memory/files/personal/notes.md/versions', {
        headers: bearer(alice.access),
      });
      expect(versions.status).toBe(200);
      const items = (
        await (versions.json() as Promise<{ items: { version: number; via: string; authorName: string }[] }>)
      ).items;
      expect(items.map((item) => item.version)).toEqual([2, 1]);
      expect(items[0]?.authorName).toBe('Alice');
      const v1 = await alice.app.request('/api/v1/memory/files/personal/notes.md/versions/1', {
        headers: bearer(alice.access),
      });
      expect(v1.status).toBe(200);
      expect(await v1.json()).toEqual({ content: '# Notes\nfirst version' });
      const missing = await alice.app.request('/api/v1/memory/files/personal/notes.md/versions/99', {
        headers: bearer(alice.access),
      });
      expect(missing.status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a stale baseVersion gets 409 conflict',
    async () => {
      const alice = await makeActor('Alice');
      await putFileOk(alice, 'personal', 'plans.md', '# Plans\nv1', 0);
      await putFileOk(alice, 'personal', 'plans.md', '# Plans\nv2', 1);
      const stale = await putFile(alice, 'personal', 'plans.md', { content: 'stale', baseVersion: 1 });
      expect(stale.status).toBe(409);
      expect((await errorBody(stale)).code).toBe('conflict');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'restore creates a new version holding the old content',
    async () => {
      const alice = await makeActor('Alice');
      await putFileOk(alice, 'personal', 'diary.md', '# Diary\nfirst entry', 0);
      await putFileOk(alice, 'personal', 'diary.md', '# Diary\nsecond entry', 1);
      const restored = await alice.app.request('/api/v1/memory/files/personal/diary.md/restore', {
        method: 'POST',
        headers: jsonBearer(alice.access),
        body: JSON.stringify({ version: 1 }),
      });
      expect(restored.status).toBe(200);
      const file = ((await restored.json()) as { file: FileJson }).file;
      expect(file.version).toBe(3);
      expect(file.content).toBe('# Diary\nfirst entry');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'deleting a standard file gets 409, other files get 204 then 404',
    async () => {
      const alice = await makeActor('Alice');
      await getFileOk(alice, 'personal', 'about.md');
      const refused = await alice.app.request('/api/v1/memory/files/personal/about.md', {
        method: 'DELETE',
        headers: bearer(alice.access),
      });
      expect(refused.status).toBe(409);
      expect((await errorBody(refused)).code).toBe('conflict');
      await putFileOk(alice, 'personal', 'temp.md', '# Temp\nx', 0);
      const deleted = await alice.app.request('/api/v1/memory/files/personal/temp.md', {
        method: 'DELETE',
        headers: bearer(alice.access),
      });
      expect(deleted.status).toBe(204);
      expect((await getFile(alice, 'personal', 'temp.md')).status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'invalid paths get 400 validation_failed',
    async () => {
      const alice = await makeActor('Alice');
      const badPaths = ['Bad.md', 'a/b/c/d.md', 'notes.txt', 'notes', '%2E%2E%2Fx.md', 'sub/.hidden.md'];
      for (const path of badPaths) {
        const put = await putFile(alice, 'personal', path, { content: 'x', baseVersion: 0 });
        expect([path, put.status]).toEqual([path, 400]);
        expect([path, (await errorBody(put)).code]).toEqual([path, 'validation_failed']);
        const get = await getFile(alice, 'personal', path);
        expect([path, get.status]).toEqual([path, 400]);
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'content over 64 KiB gets 400',
    async () => {
      const alice = await makeActor('Alice');
      const tooBig = await putFile(alice, 'personal', 'big.md', {
        content: `# Big\n${'a'.repeat(65537)}`,
        baseVersion: 0,
      });
      expect(tooBig.status).toBe(400);
      expect((await errorBody(tooBig)).code).toBe('validation_failed');
      const fits = await putFileOk(alice, 'personal', 'big.md', `# Big\n${'a'.repeat(65529)}`, 0);
      expect(fits.version).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'full-text search finds a word in a chunk and respects isolation',
    async () => {
      const alice = await makeActor('Alice');
      const bob = await makeActor('Bob');
      await putFileOk(alice, 'personal', 'snacks.md', '# Snacks\nThe best marmalade is the chunky kind.', 0);
      const found = await alice.app.request('/api/v1/memory/search?q=marmalade', { headers: bearer(alice.access) });
      expect(found.status).toBe(200);
      const items = (await found.json()) as { items: { scope: string; path: string; snippet: string }[] };
      expect(items.items.length).toBe(1);
      expect(items.items[0]?.scope).toBe('personal');
      expect(items.items[0]?.path).toBe('snacks.md');
      expect(items.items[0]?.snippet.toLowerCase()).toContain('marmalade');
      const emptyQuery = await alice.app.request('/api/v1/memory/search', { headers: bearer(alice.access) });
      expect(emptyQuery.status).toBe(400);
      const bobSearch = await bob.app.request('/api/v1/memory/search?q=marmalade', { headers: bearer(bob.access) });
      expect(bobSearch.status).toBe(200);
      expect(((await bobSearch.json()) as { items: unknown[] }).items).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'the export tar contains the visible files only',
    async () => {
      const alice = await makeActor('Alice');
      const bob = await makeActor('Bob');
      await putFileOk(alice, 'personal', 'snacks.md', '# Snacks\nmarmalade', 0);
      const aliceRes = await alice.app.request('/api/v1/memory/export', { headers: bearer(alice.access) });
      expect(aliceRes.status).toBe(200);
      expect(aliceRes.headers.get('content-type')).toBe('application/x-tar');
      const aliceEntries = parseTar(new Uint8Array(await aliceRes.arrayBuffer()));
      expect(aliceEntries.get('personal/snacks.md')).toBe('# Snacks\nmarmalade');
      const bobRes = await bob.app.request('/api/v1/memory/export', { headers: bearer(bob.access) });
      expect(bobRes.status).toBe(200);
      const bobEntries = parseTar(new Uint8Array(await bobRes.arrayBuffer()));
      expect(bobEntries.has('personal/snacks.md')).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'concurrent puts with the same baseVersion give exactly one 200 and one 409, never a 500',
    async () => {
      const alice = await makeActor('Alice');
      await putFileOk(alice, 'personal', 'race.md', '# Race\nstart', 0);
      let version = 1;
      for (let round = 0; round < 20; round += 1) {
        const [first, second] = await Promise.all([
          putFile(alice, 'personal', 'race.md', { content: `# Race\nconcurrent a${round}`, baseVersion: version }),
          putFile(alice, 'personal', 'race.md', { content: `# Race\nconcurrent b${round}`, baseVersion: version }),
        ]);
        const statuses = [first.status, second.status].sort((a, b) => a - b);
        expect(statuses).toEqual([200, 409]);
        const winner = first.status === 200 ? first : second;
        version = ((await winner.json()) as { file: FileJson }).file.version;
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'the export tar keeps a path longer than 100 bytes intact when extracted with the system tar',
    async () => {
      const alice = await makeActor('Alice');
      const longName = `${'l'.repeat(120)}.md`;
      await putFileOk(alice, 'personal', longName, '# Long\nkept whole', 0);
      const res = await alice.app.request('/api/v1/memory/export', { headers: bearer(alice.access) });
      expect(res.status).toBe(200);
      const dir = mkdtempSync(join(tmpdir(), 'hector-export-'));
      try {
        const archive = join(dir, 'memory.tar');
        writeFileSync(archive, new Uint8Array(await res.arrayBuffer()));
        const out = join(dir, 'out');
        mkdirSync(out);
        const extraction = Bun.spawnSync(['tar', '-xf', archive, '-C', out]);
        expect(new TextDecoder().decode(extraction.stderr)).toBe('');
        expect(extraction.exitCode).toBe(0);
        expect(readdirSync(join(out, 'personal'))).toEqual([longName]);
        expect(readFileSync(join(out, 'personal', longName), 'utf8')).toBe('# Long\nkept whole');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describe('memory isolation', () => {
  test(
    'user B cannot see, read, version or search A personal files',
    async () => {
      const alice = await makeActor('Alice');
      const bob = await makeActor('Bob');
      await putFileOk(alice, 'personal', 'secret.md', '# Secret\nthe passcode is rosemary', 0);
      const bobGet = await getFile(bob, 'personal', 'secret.md');
      expect(bobGet.status).toBe(404);
      expect((await errorBody(bobGet)).code).toBe('not_found');
      const bobVersions = await bob.app.request('/api/v1/memory/files/personal/secret.md/versions', {
        headers: bearer(bob.access),
      });
      expect(bobVersions.status).toBe(404);
      const bobList = await bob.app.request('/api/v1/memory/files?scope=personal', { headers: bearer(bob.access) });
      expect(((await bobList.json()) as { items: unknown[] }).items).toEqual([]);
      const bobSearch = await bob.app.request('/api/v1/memory/search?q=rosemary', { headers: bearer(bob.access) });
      expect(((await bobSearch.json()) as { items: unknown[] }).items).toEqual([]);
      await putFileOk(bob, 'personal', 'secret.md', '# Secret\nbob wrote here', 0);
      const stillAlice = await getFileOk(alice, 'personal', 'secret.md');
      expect(stillAlice.content).toBe('# Secret\nthe passcode is rosemary');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'both users see and edit household files',
    async () => {
      const alice = await makeActor('Alice');
      const bob = await makeActor('Bob');
      const about = await getFileOk(alice, 'household', 'about.md');
      expect(about.version).toBe(1);
      const editedByBob = await putFileOk(bob, 'household', 'about.md', '# Household\nwifi is downstairs', 1);
      expect(editedByBob.version).toBe(2);
      const seenByAlice = await getFileOk(alice, 'household', 'about.md');
      expect(seenByAlice.content).toBe('# Household\nwifi is downstairs');
      const bobList = await bob.app.request('/api/v1/memory/files?scope=household', { headers: bearer(bob.access) });
      const items = ((await bobList.json()) as { items: { path: string; version: number }[] }).items;
      expect(items.map((item) => [item.path, item.version])).toEqual([['about.md', 2]]);
    },
    TEST_TIMEOUT_MS,
  );
});
