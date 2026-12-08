import { afterAll, beforeAll, expect, test } from 'bun:test';
import { and, count, eq, memoryFiles, sql, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { MemoryScope } from '@hector/protocol';
import { deleteFile, listFiles, putFile } from '../memory/store';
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

interface SkillSeed {
  scope: MemoryScope;
  path: string;
  content: string;
  ageMinutes?: number;
}

const BASE_TIME = Date.parse('2026-01-01T12:00:00Z');
const MINUTE_MS = 60_000;
const SKILLS_HEADING = '## Skills';

function authFor(userId: string) {
  return { userId, role: 'member' as const, deviceId: 'itest-device', via: 'bearer' as const };
}

async function seedSkills(userId: string, skills: SkillSeed[]): Promise<void> {
  await withUser(db.app, authFor(userId), async (tx) => {
    for (const skill of skills) {
      await putFile(tx, {
        scope: skill.scope,
        path: skill.path,
        content: skill.content,
        baseVersion: 0,
        userId,
        via: 'user',
        now: new Date(BASE_TIME - (skill.ageMinutes ?? 0) * MINUTE_MS),
      });
    }
  });
}

async function removeHouseholdSkills(userId: string): Promise<void> {
  await withUser(db.app, authFor(userId), async (tx) => {
    for (const file of await listFiles(tx, 'household')) {
      if (file.path.startsWith('skills/')) {
        await deleteFile(tx, { scope: 'household', path: file.path, userId });
      }
    }
  });
}

async function promptFor(userId: string): Promise<string> {
  const ctx = testDeps({ db: { app: db.app, auth: db.auth } });
  return buildSystemPrompt(ctx.deps, authFor(userId), '');
}

function skillLines(prompt: string): string[] {
  return prompt.split('\n').filter((line) => /^\[(personal|household)\/skills\//.test(line));
}

const skillCases: Record<string, { seeds: SkillSeed[]; expected: string[] }> = {
  'lists personal and household skills with their first non-empty line': {
    seeds: [
      { scope: 'personal', path: 'skills/deploy.md', content: '\n  \n  # Deploy the blog  \nrun the script\n' },
      {
        scope: 'household',
        path: 'skills/bins.md',
        content: 'Put the bins out on Thursday\nand Sunday',
        ageMinutes: 1,
      },
    ],
    expected: [
      '[personal/skills/deploy.md] # Deploy the blog',
      '[household/skills/bins.md] Put the bins out on Thursday',
    ],
  },
  'trims long first lines to 120 characters': {
    seeds: [{ scope: 'personal', path: 'skills/long.md', content: `${'x'.repeat(300)}\nsecond line` }],
    expected: [`[personal/skills/long.md] ${'x'.repeat(120)}`],
  },
  'ignores files outside skills/': {
    seeds: [
      { scope: 'personal', path: 'notes.md', content: 'not a skill' },
      { scope: 'personal', path: 'skillset.md', content: 'not a skill either' },
      { scope: 'personal', path: 'skills/real.md', content: 'a real skill' },
    ],
    expected: ['[personal/skills/real.md] a real skill'],
  },
  'orders newest first across scopes': {
    seeds: [
      { scope: 'personal', path: 'skills/old.md', content: 'old', ageMinutes: 30 },
      { scope: 'household', path: 'skills/mid.md', content: 'mid', ageMinutes: 20 },
      { scope: 'personal', path: 'skills/new.md', content: 'new', ageMinutes: 10 },
    ],
    expected: ['[personal/skills/new.md] new', '[household/skills/mid.md] mid', '[personal/skills/old.md] old'],
  },
};

for (const [name, tc] of Object.entries(skillCases)) {
  test(
    `system prompt ${name}`,
    async () => {
      const userId = await seedUser(db.auth, { role: 'member', displayName: 'Skiller' });
      try {
        await seedSkills(userId, tc.seeds);
        const prompt = await promptFor(userId);
        expect(prompt).toContain(SKILLS_HEADING);
        expect(prompt).toContain('memory_read');
        expect(prompt).toContain('memory_write');
        expect(skillLines(prompt)).toEqual(tc.expected);
        expect(prompt).not.toContain('use memory_list for the rest');
      } finally {
        await removeHouseholdSkills(userId);
      }
    },
    TEST_TIMEOUT_MS,
  );
}

test(
  'system prompt omits the skills section when there are no skills',
  async () => {
    const userId = await seedUser(db.auth, { role: 'member', displayName: 'Plain' });
    await seedSkills(userId, [{ scope: 'personal', path: 'notes.md', content: 'just a note' }]);
    const prompt = await promptFor(userId);
    expect(prompt).not.toContain(SKILLS_HEADING);
    expect(skillLines(prompt)).toEqual([]);
  },
  TEST_TIMEOUT_MS,
);

test(
  'system prompt caps the skills at 50 newest and says so',
  async () => {
    const userId = await seedUser(db.auth, { role: 'member', displayName: 'Collector' });
    const total = 53;
    try {
      await seedSkills(
        userId,
        Array.from({ length: total }, (_unused, i) => ({
          scope: i % 2 === 0 ? ('personal' as const) : ('household' as const),
          path: `skills/s${String(i).padStart(2, '0')}.md`,
          content: `skill ${i}`,
          ageMinutes: i,
        })),
      );
      const prompt = await promptFor(userId);
      const lines = skillLines(prompt);
      expect(lines).toHaveLength(50);
      expect(lines[0]).toBe('[personal/skills/s00.md] skill 0');
      expect(lines[49]).toBe('[household/skills/s49.md] skill 49');
      expect(prompt).not.toContain('skills/s50.md');
      expect(prompt).toContain('Only the 50 newest skills are listed; use memory_list for the rest.');
    } finally {
      await removeHouseholdSkills(userId);
    }
  },
  TEST_TIMEOUT_MS,
);

test(
  "system prompt never includes another user's personal skills",
  async () => {
    const alice = await seedUser(db.auth, { role: 'member', displayName: 'Alice' });
    const bob = await seedUser(db.auth, { role: 'member', displayName: 'Bob' });
    await seedSkills(alice, [{ scope: 'personal', path: 'skills/alice-secret.md', content: 'Alice only procedure' }]);
    await seedSkills(bob, [{ scope: 'personal', path: 'skills/bob.md', content: 'Bob procedure' }]);
    const forBob = await promptFor(bob);
    expect(forBob).toContain('[personal/skills/bob.md] Bob procedure');
    expect(forBob).not.toContain('alice-secret');
    expect(forBob).not.toContain('Alice only procedure');
    const forAlice = await promptFor(alice);
    expect(forAlice).not.toContain('Bob procedure');
  },
  TEST_TIMEOUT_MS,
);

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
