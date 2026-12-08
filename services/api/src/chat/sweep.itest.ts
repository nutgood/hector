import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { approvals, eq, messages, threads, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { testDeps } from '../test-helpers';
import { seedUser } from '../test-seed';
import { sweepInterruptedTurns } from './sweep';

const TEST_TIMEOUT_MS = 60_000;
const MINUTE_MS = 60 * 1000;

let tdb: TestDatabase;

interface Row {
  status: string;
  error: string | null;
  createdAt: Date;
}

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

async function seedTurn(userId: string, status: string, createdAt: Date): Promise<string> {
  return withUser(tdb.app, { userId, role: 'member' }, async (tx) => {
    const threadRows = await tx.insert(threads).values({ userId, title: 'Sweep thread' }).returning({ id: threads.id });
    const thread = threadRows[0];
    if (thread === undefined) {
      throw new Error('thread insert returned no row');
    }
    const rows = await tx
      .insert(messages)
      .values({ threadId: thread.id, userId, role: 'assistant', content: '', status, createdAt })
      .returning({ id: messages.id });
    const row = rows[0];
    if (row === undefined) {
      throw new Error('message insert returned no row');
    }
    return row.id;
  });
}

async function rowById(userId: string, id: string): Promise<Row> {
  return withUser(tdb.app, { userId, role: 'member' }, async (tx) => {
    const rows = await tx
      .select({ status: messages.status, error: messages.error, createdAt: messages.createdAt })
      .from(messages)
      .where(eq(messages.id, id))
      .limit(1);
    const row = rows[0];
    if (row === undefined) {
      throw new Error('message row not found');
    }
    return row;
  });
}

interface ApprovalRow {
  status: string;
  decidedAt: Date | null;
}

async function seedApproval(userId: string, status: string, createdAt: Date): Promise<string> {
  return withUser(tdb.app, { userId, role: 'member' }, async (tx) => {
    const rows = await tx
      .insert(approvals)
      .values({
        userId,
        threadId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        tool: 'shell',
        input: { command: 'ls' },
        tier: 1,
        tainted: false,
        status,
        createdAt,
      })
      .returning({ id: approvals.id });
    const row = rows[0];
    if (row === undefined) {
      throw new Error('approval insert returned no row');
    }
    return row.id;
  });
}

async function approvalById(userId: string, id: string): Promise<ApprovalRow> {
  return withUser(tdb.app, { userId, role: 'member' }, async (tx) => {
    const rows = await tx
      .select({ status: approvals.status, decidedAt: approvals.decidedAt })
      .from(approvals)
      .where(eq(approvals.id, id))
      .limit(1);
    const row = rows[0];
    if (row === undefined) {
      throw new Error('approval row not found');
    }
    return row;
  });
}

test(
  'the sweep marks old streaming rows and leaves fresh and finished ones alone',
  async () => {
    const clock = new FakeClock();
    const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
    const userId = await seedUser(tdb.auth, { role: 'member' });
    const now = clock.now();
    const oldStreaming = await seedTurn(userId, 'streaming', new Date(now.getTime() - 16 * MINUTE_MS));
    const freshStreaming = await seedTurn(userId, 'streaming', now);
    const oldComplete = await seedTurn(userId, 'complete', new Date(now.getTime() - 60 * MINUTE_MS));

    const swept = await sweepInterruptedTurns(ctx.deps);
    expect(swept).toBe(1);

    const interrupted = await rowById(userId, oldStreaming);
    expect(interrupted.status).toBe('error');
    expect(interrupted.error).toBe('Interrupted');
    const fresh = await rowById(userId, freshStreaming);
    expect(fresh.status).toBe('streaming');
    expect(fresh.error).toBeNull();
    const done = await rowById(userId, oldComplete);
    expect(done.status).toBe('complete');
    expect(done.error).toBeNull();
  },
  TEST_TIMEOUT_MS,
);

test(
  'the sweep expires stale pending approvals and leaves fresh and decided ones alone',
  async () => {
    const clock = new FakeClock();
    const ctx = testDeps({ clock, db: { app: tdb.app, auth: tdb.auth } });
    const userId = await seedUser(tdb.auth, { role: 'member' });
    const now = clock.now();
    const stalePending = await seedApproval(userId, 'pending', new Date(now.getTime() - 16 * MINUTE_MS));
    const freshPending = await seedApproval(userId, 'pending', now);
    const approved = await seedApproval(userId, 'approved', new Date(now.getTime() - 60 * MINUTE_MS));

    const swept = await sweepInterruptedTurns(ctx.deps);
    expect(swept).toBe(1);

    const expired = await approvalById(userId, stalePending);
    expect(expired.status).toBe('expired');
    expect(expired.decidedAt?.toISOString()).toBe(now.toISOString());
    const pending = await approvalById(userId, freshPending);
    expect(pending.status).toBe('pending');
    expect(pending.decidedAt).toBeNull();
    const decided = await approvalById(userId, approved);
    expect(decided.status).toBe('approved');
    expect(decided.decidedAt).toBeNull();
  },
  TEST_TIMEOUT_MS,
);
