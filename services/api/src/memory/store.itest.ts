import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { HttpError } from '@hector/core';
import {
  and,
  count,
  createDb,
  type Db,
  eq,
  memoryChunks,
  memoryFiles,
  memoryVersions,
  sql,
  withUser,
} from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { seedUser } from '../test-seed';
import { deleteFile, getFile, listFiles, listVersions, putFile, restoreVersion, searchMemory } from './store';

const TEST_TIMEOUT_MS = 60_000;

let tdb: TestDatabase;
let clockMs = Date.UTC(2026, 10, 1);

function now(): Date {
  clockMs += 1000;
  return new Date(clockMs);
}

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

async function makeUser(displayName: string): Promise<string> {
  return seedUser(tdb.auth, { role: 'member', displayName });
}

function asUser(userId: string) {
  return { userId, role: 'member' as const };
}

type PutOutcome = 'ok' | 'conflict' | 'error';

function putAttempt(db: Db, userId: string, path: string, baseVersion: number, content: string): Promise<PutOutcome> {
  return withUser(db, asUser(userId), (tx) =>
    putFile(tx, { scope: 'personal', path, content, baseVersion, userId, via: 'user', now: now() }),
  ).then(
    () => 'ok',
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'conflict' ? 'conflict' : 'error',
  );
}

describe('memory store', () => {
  test(
    'getFile lazily creates the standard file once and 404s on anything else',
    async () => {
      const alice = await makeUser('Alice');
      const first = await withUser(tdb.app, asUser(alice), (tx) =>
        getFile(tx, { scope: 'personal', path: 'about.md', userId: alice }, now()),
      );
      expect(first.version).toBe(1);
      expect(first.content.startsWith('# About')).toBe(true);
      expect(first.ownerId).toBe(alice);
      const again = await withUser(tdb.app, asUser(alice), (tx) =>
        getFile(tx, { scope: 'personal', path: 'about.md', userId: alice }, now()),
      );
      expect(again.id).toBe(first.id);
      expect(again.version).toBe(1);
      let err: unknown;
      try {
        await withUser(tdb.app, asUser(alice), (tx) =>
          getFile(tx, { scope: 'personal', path: 'nope.md', userId: alice }, now()),
        );
      } catch (caught) {
        err = caught;
      }
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'ten concurrent getFile calls lazily create a missing standard file exactly once',
    async () => {
      const alice = await makeUser('Alice');
      const wide = createDb(tdb.appUrl, 12);
      try {
        for (const path of ['about.md', 'interests.md', 'preferences.md']) {
          const results = await Promise.all(
            Array.from({ length: 10 }, () =>
              withUser(wide.db, asUser(alice), (tx) => getFile(tx, { scope: 'personal', path, userId: alice }, now())),
            ),
          );
          expect(new Set(results.map((row) => row.id)).size).toBe(1);
          expect(results.every((row) => row.version === 1)).toBe(true);
          const fileRows = await withUser(wide.db, asUser(alice), (tx) =>
            tx
              .select({ n: count() })
              .from(memoryFiles)
              .where(
                and(eq(memoryFiles.scope, 'personal'), eq(memoryFiles.ownerId, alice), eq(memoryFiles.path, path)),
              ),
          );
          expect(fileRows[0]?.n).toBe(1);
          const versionRows = await withUser(wide.db, asUser(alice), (tx) =>
            tx
              .select({ n: count() })
              .from(memoryVersions)
              .innerJoin(memoryFiles, eq(memoryFiles.id, memoryVersions.fileId))
              .where(
                and(eq(memoryFiles.scope, 'personal'), eq(memoryFiles.ownerId, alice), eq(memoryFiles.path, path)),
              ),
          );
          expect(versionRows[0]?.n).toBe(1);
          const chunkRows = await withUser(wide.db, asUser(alice), (tx) =>
            tx
              .select({ n: count() })
              .from(memoryChunks)
              .innerJoin(memoryFiles, eq(memoryFiles.id, memoryChunks.fileId))
              .where(eq(memoryFiles.path, path)),
          );
          expect(chunkRows[0]?.n).toBeGreaterThan(0);
        }
      } finally {
        await wide.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'put creates version 1, bumps to version 2, keeps version rows and replaces chunks',
    async () => {
      const alice = await makeUser('Alice');
      const created = await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'notes.md',
          content: '# Notes\nI like paddling a kayak.',
          baseVersion: 0,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      expect(created.version).toBe(1);
      const updated = await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'notes.md',
          content: '# Notes\nI like paddling a kayak.\n\n## Trips\nThe lake on Sunday.',
          baseVersion: 1,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      expect(updated.version).toBe(2);
      const versions = await withUser(tdb.app, asUser(alice), (tx) =>
        listVersions(tx, { scope: 'personal', path: 'notes.md', userId: alice }),
      );
      expect(versions.map((row) => row.version)).toEqual([2, 1]);
      expect(versions[0]?.authorName).toBe('Alice');
      expect(versions[0]?.via).toBe('user');
      const found = await withUser(tdb.app, asUser(alice), (tx) => searchMemory(tx, 'kayak', 8));
      expect(found.map((item) => item.path)).toEqual(['notes.md']);
      expect(found[0]?.snippet.includes('kayak')).toBe(true);
      const chunkRows = await withUser(tdb.app, asUser(alice), (tx) =>
        tx
          .select({ ord: memoryChunks.ord })
          .from(memoryChunks)
          .innerJoin(memoryFiles, eq(memoryFiles.id, memoryChunks.fileId))
          .where(eq(memoryFiles.path, 'notes.md')),
      );
      expect(chunkRows.length).toBe(2);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a stale baseVersion conflicts and nothing is written',
    async () => {
      const alice = await makeUser('Alice');
      await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'plans.md',
          content: '# Plans\nv1',
          baseVersion: 0,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'plans.md',
          content: '# Plans\nv2',
          baseVersion: 1,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      let err: unknown;
      try {
        await withUser(tdb.app, asUser(alice), (tx) =>
          putFile(tx, {
            scope: 'personal',
            path: 'plans.md',
            content: '# Plans\nstale',
            baseVersion: 1,
            userId: alice,
            via: 'user',
            now: now(),
          }),
        );
      } catch (caught) {
        err = caught;
      }
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(409);
      expect((err as HttpError).code).toBe('conflict');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'restore writes the old content as a new version',
    async () => {
      const alice = await makeUser('Alice');
      await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'diary.md',
          content: '# Diary\nfirst entry',
          baseVersion: 0,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'diary.md',
          content: '# Diary\nsecond entry',
          baseVersion: 1,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      const restored = await withUser(tdb.app, asUser(alice), (tx) =>
        restoreVersion(tx, { scope: 'personal', path: 'diary.md', userId: alice }, 1, alice, 'user', now()),
      );
      expect(restored.version).toBe(3);
      expect(restored.content).toBe('# Diary\nfirst entry');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'delete refuses standard files and cascades versions and chunks',
    async () => {
      const alice = await makeUser('Alice');
      await withUser(tdb.app, asUser(alice), (tx) =>
        getFile(tx, { scope: 'personal', path: 'about.md', userId: alice }, now()),
      );
      let refused: unknown;
      try {
        await withUser(tdb.app, asUser(alice), (tx) =>
          deleteFile(tx, { scope: 'personal', path: 'about.md', userId: alice }),
        );
      } catch (caught) {
        refused = caught;
      }
      expect((refused as HttpError).status).toBe(409);
      const file = await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'gone.md',
          content: '# Gone\nbye',
          baseVersion: 0,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      await withUser(tdb.app, asUser(alice), (tx) =>
        deleteFile(tx, { scope: 'personal', path: 'gone.md', userId: alice }),
      );
      const orphans = await withUser(tdb.app, asUser(alice), (tx) =>
        tx.select({ id: memoryChunks.id }).from(memoryChunks).where(eq(memoryChunks.fileId, file.id)),
      );
      expect(orphans.length).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a direct hector_app select as another user returns nothing of the first user chunks',
    async () => {
      const alice = await makeUser('Alice');
      const bob = await makeUser('Bob');
      await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'private.md',
          content: '# Private\nthe passcode is rosemary',
          baseVersion: 0,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'household',
          path: 'shared.md',
          content: '# Shared\nthe wifi code is rosemary too',
          baseVersion: 0,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      const aliceChunks = await withUser(tdb.app, asUser(alice), (tx) =>
        tx
          .select({ text: memoryChunks.text })
          .from(memoryChunks)
          .innerJoin(memoryFiles, eq(memoryFiles.id, memoryChunks.fileId)),
      );
      const bobChunks = await withUser(tdb.app, asUser(bob), (tx) =>
        tx
          .select({ text: memoryChunks.text })
          .from(memoryChunks)
          .innerJoin(memoryFiles, eq(memoryFiles.id, memoryChunks.fileId)),
      );
      const texts = bobChunks.map((row) => row.text);
      expect(texts.some((text) => text.includes('passcode'))).toBe(false);
      expect(texts.some((text) => text.includes('wifi'))).toBe(true);
      expect(aliceChunks.length).toBeGreaterThan(bobChunks.length);
      const bobPersonal = await withUser(tdb.app, asUser(bob), (tx) =>
        tx.select({ path: memoryFiles.path }).from(memoryFiles).where(eq(memoryFiles.scope, 'personal')),
      );
      expect(bobPersonal.length).toBe(0);
      const bobSearch = await withUser(tdb.app, asUser(bob), (tx) => searchMemory(tx, 'rosemary', 8));
      expect(bobSearch.map((item) => item.path)).toEqual(['shared.md']);
      const bobList = await withUser(tdb.app, asUser(bob), (tx) => listFiles(tx));
      expect(bobList.map((row) => `${row.scope}/${row.path}`)).toEqual(['household/shared.md']);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'the household path is unique with nulls not distinct',
    async () => {
      const alice = await makeUser('Alice');
      const values = {
        scope: 'household',
        ownerId: null,
        path: 'dup.md',
        content: 'x',
        version: 1,
        updatedBy: alice,
        updatedVia: 'user',
      };
      await withUser(tdb.app, asUser(alice), (tx) => tx.insert(memoryFiles).values(values));
      let err: unknown;
      try {
        await withUser(tdb.app, asUser(alice), (tx) => tx.insert(memoryFiles).values(values));
      } catch (caught) {
        err = caught;
      }
      expect((err as { cause?: { code?: string } }).cause?.code).toBe('23505');
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'two concurrent puts with the same baseVersion yield exactly one winner and one 409',
    async () => {
      const alice = await makeUser('Alice');
      await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'race.md',
          content: '# Race\nstart',
          baseVersion: 0,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      const wide = createDb(tdb.appUrl, 8);
      try {
        let version = 1;
        for (let round = 0; round < 20; round += 1) {
          const outcomes = await Promise.all([
            putAttempt(wide.db, alice, 'race.md', version, `# Race\ncontender a${round}`),
            putAttempt(wide.db, alice, 'race.md', version, `# Race\ncontender b${round}`),
          ]);
          expect(outcomes.sort()).toEqual(['conflict', 'ok']);
          version += 1;
        }
      } finally {
        await wide.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'two concurrent first creates yield exactly one winner and one 409',
    async () => {
      const alice = await makeUser('Alice');
      const wide = createDb(tdb.appUrl, 8);
      try {
        for (let round = 0; round < 20; round += 1) {
          const path = `fresh${round}.md`;
          const outcomes = await Promise.all([
            putAttempt(wide.db, alice, path, 0, '# Fresh\na'),
            putAttempt(wide.db, alice, path, 0, '# Fresh\nb'),
          ]);
          expect(outcomes.sort()).toEqual(['conflict', 'ok']);
        }
      } finally {
        await wide.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    'a direct memory_chunks select as another user never returns private chunk rows, even without a join',
    async () => {
      const alice = await makeUser('Alice');
      const bob = await makeUser('Bob');
      await withUser(tdb.app, asUser(alice), (tx) =>
        putFile(tx, {
          scope: 'personal',
          path: 'vault.md',
          content: '# Vault\nthe vault code is juniper',
          baseVersion: 0,
          userId: alice,
          via: 'user',
          now: now(),
        }),
      );
      const aliceChunkIds = new Set(
        (
          await withUser(tdb.app, asUser(alice), (tx) =>
            tx
              .select({ id: memoryChunks.id })
              .from(memoryChunks)
              .innerJoin(memoryFiles, eq(memoryFiles.id, memoryChunks.fileId))
              .where(eq(memoryFiles.path, 'vault.md')),
          )
        ).map((row) => row.id),
      );
      expect(aliceChunkIds.size).toBeGreaterThan(0);
      const aliceDirect = await withUser(tdb.app, asUser(alice), (tx) =>
        tx.select({ id: memoryChunks.id, text: memoryChunks.text }).from(memoryChunks),
      );
      expect(aliceDirect.filter((row) => aliceChunkIds.has(row.id)).length).toBe(aliceChunkIds.size);
      expect(aliceDirect.some((row) => row.text.includes('juniper'))).toBe(true);
      const bobDirect = await withUser(tdb.app, asUser(bob), (tx) =>
        tx.select({ id: memoryChunks.id, text: memoryChunks.text }).from(memoryChunks),
      );
      expect(bobDirect.filter((row) => aliceChunkIds.has(row.id))).toEqual([]);
      expect(bobDirect.some((row) => row.text.includes('juniper'))).toBe(false);
      const owner = createDb(tdb.ownerUrl, 1);
      try {
        await owner.db.execute(sql`alter table memory_chunks disable row level security`);
        const bobWithoutRls = await withUser(tdb.app, asUser(bob), (tx) =>
          tx.select({ id: memoryChunks.id }).from(memoryChunks),
        );
        expect(bobWithoutRls.filter((row) => aliceChunkIds.has(row.id)).length).toBe(aliceChunkIds.size);
      } finally {
        await owner.db.execute(sql`alter table memory_chunks enable row level security`);
        await owner.close();
      }
      const afterRevert = await withUser(tdb.app, asUser(bob), (tx) =>
        tx.select({ id: memoryChunks.id }).from(memoryChunks),
      );
      expect(afterRevert.filter((row) => aliceChunkIds.has(row.id))).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
