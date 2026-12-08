import { expect, test } from 'bun:test';
import type { MemoryFile, MemoryFileEntry, MemorySearchResult, MemoryVersionEntry } from '@hector/protocol';
import type { Api, FetchLike } from './api';
import { ApiError, createApi } from './api';
import {
  deleteMemoryFile,
  exportMemory,
  getMemoryFile,
  getMemoryVersion,
  isConflict,
  isStandardFile,
  listMemoryFiles,
  listMemoryVersions,
  memoryFilePath,
  putMemoryFile,
  restoreMemoryVersion,
  searchMemory,
} from './memory-api';

const stamp = '2026-12-07T10:00:00.000Z';

const entry: MemoryFileEntry = {
  scope: 'personal',
  path: 'projects/garden.md',
  version: 3,
  updatedAt: stamp,
  updatedVia: 'agent',
};

const file: MemoryFile = { ...entry, content: '# Garden\n' };

const versionRow: MemoryVersionEntry = { version: 2, via: 'user', authorName: 'Leca', createdAt: stamp };

const hit: MemorySearchResult = { scope: 'household', path: 'about.md', snippet: 'tomatoes in the south bed' };

type RecordedCall = { url: string; method: string; body: string | null };

function failure(status: number, code: string): Response {
  return json(status, { error: { code, message: code, requestId: 'req-1' } });
}

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

function fakeClient(...responses: Response[]): { client: Api; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const queue = [...responses];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({
      url: input,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? init.body : null,
    });
    const next = queue.shift();
    if (next === undefined) {
      throw new Error(`unexpected request ${input}`);
    }
    return next;
  };
  const client = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
    fetchImpl,
  });
  return { client, calls };
}

const root = 'http://api.test/api/v1';

test('listMemoryFiles gets every file without a scope', async () => {
  const { client, calls } = fakeClient(json(200, { items: [entry] }));

  expect(await listMemoryFiles(client)).toEqual([entry]);
  expect(calls[0]).toEqual({ url: `${root}/memory/files`, method: 'GET', body: null });
});

test('listMemoryFiles filters by scope', async () => {
  const { client, calls } = fakeClient(json(200, { items: [] }));

  await listMemoryFiles(client, 'household');

  expect(calls[0]?.url).toBe(`${root}/memory/files?scope=household`);
});

test('getMemoryFile reads a nested path', async () => {
  const { client, calls } = fakeClient(json(200, { file }));

  expect(await getMemoryFile(client, 'personal', 'projects/garden.md')).toEqual(file);
  expect(calls[0]?.url).toBe(`${root}/memory/files/personal/projects/garden.md`);
});

test('putMemoryFile sends the content with the base version', async () => {
  const { client, calls } = fakeClient(json(200, { file: { ...file, version: 4 } }));

  const saved = await putMemoryFile(client, 'personal', 'projects/garden.md', '# Garden\nbeans', 3);

  expect(saved.version).toBe(4);
  expect(calls[0]?.method).toBe('PUT');
  expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ content: '# Garden\nbeans', baseVersion: 3 });
});

test('putMemoryFile surfaces a version conflict', async () => {
  const { client } = fakeClient(failure(409, 'conflict'));

  const error = await putMemoryFile(client, 'personal', 'about.md', 'x', 1).catch((cause: unknown) => cause);

  expect(error).toBeInstanceOf(ApiError);
  expect(isConflict(error)).toBe(true);
});

test('deleteMemoryFile deletes the file', async () => {
  const { client, calls } = fakeClient(new Response(null, { status: 204 }));

  await deleteMemoryFile(client, 'household', 'recipes.md');

  expect(calls[0]).toEqual({ url: `${root}/memory/files/household/recipes.md`, method: 'DELETE', body: null });
});

test('listMemoryVersions returns the history', async () => {
  const { client, calls } = fakeClient(json(200, { items: [versionRow] }));

  expect(await listMemoryVersions(client, 'personal', 'about.md')).toEqual([versionRow]);
  expect(calls[0]?.url).toBe(`${root}/memory/files/personal/about.md/versions`);
});

test('getMemoryVersion returns one version content', async () => {
  const { client, calls } = fakeClient(json(200, { content: '# About\nold' }));

  expect(await getMemoryVersion(client, 'personal', 'about.md', 2)).toBe('# About\nold');
  expect(calls[0]?.url).toBe(`${root}/memory/files/personal/about.md/versions/2`);
});

test('restoreMemoryVersion posts the version', async () => {
  const { client, calls } = fakeClient(json(200, { file: { ...file, version: 5 } }));

  const restored = await restoreMemoryVersion(client, 'personal', 'projects/garden.md', 2);

  expect(restored.version).toBe(5);
  expect(calls[0]?.url).toBe(`${root}/memory/files/personal/projects/garden.md/restore`);
  expect(calls[0]?.method).toBe('POST');
  expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ version: 2 });
});

test('searchMemory encodes the query', async () => {
  const { client, calls } = fakeClient(json(200, { items: [hit] }));

  expect(await searchMemory(client, 'south bed & beans')).toEqual([hit]);
  expect(calls[0]?.url).toBe(`${root}/memory/search?q=south%20bed%20%26%20beans`);
});

test('exportMemory returns the archive bytes', async () => {
  const { client, calls } = fakeClient(
    new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'application/x-tar' } }),
  );

  const blob = await exportMemory(client);

  expect(calls[0]?.url).toBe(`${root}/memory/export`);
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
});

test('exportMemory refreshes an expired session once', async () => {
  const { client, calls } = fakeClient(
    failure(401, 'session_expired'),
    json(200, {
      session: { deviceId: '2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11', accessExpiresAt: stamp, refreshExpiresAt: stamp },
    }),
    new Response(new Uint8Array([9]), { status: 200 }),
  );

  const blob = await exportMemory(client);

  expect(calls.map((call) => call.url)).toEqual([
    `${root}/memory/export`,
    `${root}/auth/refresh`,
    `${root}/memory/export`,
  ]);
  expect(blob.size).toBe(1);
});

test('exportMemory throws the API error', async () => {
  const { client } = fakeClient(failure(500, 'internal'));

  const error = await exportMemory(client).catch((cause: unknown) => cause);

  expect(error).toBeInstanceOf(ApiError);
  expect(isConflict(error)).toBe(false);
});

const standardCases: Record<string, { scope: 'personal' | 'household'; path: string; expected: boolean }> = {
  'personal about': { scope: 'personal', path: 'about.md', expected: true },
  'personal people': { scope: 'personal', path: 'people.md', expected: true },
  'household about': { scope: 'household', path: 'about.md', expected: true },
  'household preferences': { scope: 'household', path: 'preferences.md', expected: false },
  'nested file': { scope: 'personal', path: 'projects/about.md', expected: false },
};

for (const [name, tc] of Object.entries(standardCases)) {
  test(`isStandardFile · ${name}`, () => {
    expect(isStandardFile(tc.scope, tc.path)).toBe(tc.expected);
  });
}

test('memoryFilePath keeps the segments', () => {
  expect(memoryFilePath('personal', 'a/b/c.md')).toBe('/memory/files/personal/a/b/c.md');
});
