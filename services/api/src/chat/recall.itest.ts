import { afterAll, beforeAll, expect, test } from 'bun:test';
import { and, count, eq, memoryFiles, sql, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { testDeps } from '../test-helpers';
import { seedUser } from '../test-seed';
import { buildSystemPrompt } from './recall';

const TEST_TIMEOUT_MS = 60_000;
const HOLDER_SLEEP_S = 2;
const RECALL_BUDGET_MS = 1_000;

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await db.close();
}, TEST_TIMEOUT_MS);

async function globalLockHolders(): Promise<number> {
  const rows = (await db.app.execute(
    sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and granted and objid = hashtext('hector-memory-recall')`,
  )) as unknown as { n: number }[];
  return rows[0]?.n ?? 0;
}

async function waitUntilGlobalLockHeld(): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    if ((await globalLockHolders()) > 0) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error('advisory lock holder never appeared');
    }
    await Bun.sleep(25);
  }
}

test(
  "two users' recalls run concurrently without blocking each other",
  async () => {
    const ctx = testDeps({ db: { app: db.app, auth: db.auth } });
    const alice = await seedUser(db.auth, { role: 'member', displayName: 'Alice' });
    const bob = await seedUser(db.auth, { role: 'member', displayName: 'Bob' });
    const authFor = (userId: string) => ({
      userId,
      role: 'member' as const,
      deviceId: 'itest-device',
      via: 'bearer' as const,
    });
    const holder = db.app.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hector-memory-recall'))`);
      await tx.execute(sql`select pg_sleep(${HOLDER_SLEEP_S})`);
    });
    try {
      await waitUntilGlobalLockHeld();
      const started = Date.now();
      const [forAlice, forBob] = await Promise.all([
        buildSystemPrompt(ctx.deps, authFor(alice), 'kayak'),
        buildSystemPrompt(ctx.deps, authFor(bob), 'kayak'),
      ]);
      expect(Date.now() - started).toBeLessThan(RECALL_BUDGET_MS);
      expect(forAlice).toContain('[personal/about.md]\n# About');
      expect(forAlice).toContain('[personal/preferences.md]\n# Preferences');
      expect(forAlice).toContain('[household/about.md]\n# Household');
      expect(forBob).toContain('[personal/about.md]\n# About');
      expect(forBob).toContain('[household/about.md]\n# Household');
      const household = await withUser(db.app, { userId: alice, role: 'member' }, (tx) =>
        tx
          .select({ n: count() })
          .from(memoryFiles)
          .where(and(eq(memoryFiles.scope, 'household'), eq(memoryFiles.path, 'about.md'))),
      );
      expect(household[0]?.n).toBe(1);
    } finally {
      await holder;
    }
  },
  TEST_TIMEOUT_MS,
);
