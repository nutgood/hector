import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createLogger, FakeClock, loadConfig } from '@hector/core';
import { auditEvents, eq, invites } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { hashToken } from '../auth/tokens';
import { runAdminCommand } from './admin';

const TEST_TIMEOUT_MS = 60_000;

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  await tdb.close();
}, TEST_TIMEOUT_MS);

function harness() {
  const out: string[] = [];
  const err: string[] = [];
  const logs: string[] = [];
  const config = loadConfig({ HECTOR_ENV: 'test', HECTOR_PUBLIC_URL: 'https://hector.test' });
  const deps = {
    config,
    db: tdb.auth,
    clock: new FakeClock(),
    logger: createLogger(config, {
      write: (line) => {
        logs.push(line);
      },
    }),
    out: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
  };
  return { out, err, logs, deps };
}

test(
  'invite prints one URL and stores the hashed token',
  async () => {
    const { out, err, deps } = harness();
    const code = await runAdminCommand(['invite', '--name', 'Ada', '--role', 'admin'], deps);
    expect(code).toBe(0);
    expect(out.length).toBe(1);
    expect(err.length).toBe(0);
    const line = out[0] ?? '';
    expect(line).toMatch(/^https:\/\/hector\.test\/invite#hci_[A-Za-z0-9_-]{43}$/);

    const token = line.split('#')[1] ?? '';
    const rows = await tdb.auth
      .select()
      .from(invites)
      .where(eq(invites.tokenHash, hashToken(token)));
    const row = rows[0];
    if (row === undefined) {
      throw new Error('invite row not found by token hash');
    }
    expect(row.role).toBe('admin');
    expect(row.createdBy).toBeNull();
    expect(row.name).toBe('Ada');
    expect((await tdb.auth.select({ id: invites.id }).from(invites)).length).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'missing --name returns 2',
  async () => {
    const { out, err, deps } = harness();
    const code = await runAdminCommand(['invite', '--role', 'member'], deps);
    expect(code).toBe(2);
    expect(out.length).toBe(0);
    expect(err.length).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'an invalid role returns 2',
  async () => {
    const { deps } = harness();
    const code = await runAdminCommand(['invite', '--name', 'Ada', '--role', 'owner'], deps);
    expect(code).toBe(2);
  },
  TEST_TIMEOUT_MS,
);

test(
  'ttl-hours out of range returns 2',
  async () => {
    const { deps } = harness();
    const code = await runAdminCommand(['invite', '--name', 'Ada', '--ttl-hours', '0'], deps);
    expect(code).toBe(2);
  },
  TEST_TIMEOUT_MS,
);

test(
  'an unknown subcommand returns 2',
  async () => {
    const { out, err, deps } = harness();
    const code = await runAdminCommand(['bogus'], deps);
    expect(code).toBe(2);
    expect(out.length).toBe(0);
    expect(err.length).toBe(1);
  },
  TEST_TIMEOUT_MS,
);

test(
  'a successful invite writes exactly one invite.created audit event without the token',
  async () => {
    const { out, deps } = harness();
    const code = await runAdminCommand(['invite', '--name', 'Turing', '--role', 'member'], deps);
    expect(code).toBe(0);
    const token = (out[0] ?? '').split('#')[1] ?? '';
    expect(token).not.toBe('');

    const inviteRows = await tdb.auth
      .select({ id: invites.id })
      .from(invites)
      .where(eq(invites.tokenHash, hashToken(token)));
    const inviteRow = inviteRows[0];
    if (inviteRow === undefined) {
      throw new Error('invite row not found by token hash');
    }

    const auditRows = await tdb.auth.select().from(auditEvents).where(eq(auditEvents.action, 'invite.created'));
    const mine = auditRows.filter((row) => row.data.inviteId === inviteRow.id);
    expect(mine.length).toBe(1);
    const row = mine[0];
    if (row === undefined) {
      throw new Error('invite.created audit row missing');
    }
    expect(row.actorUserId).toBeNull();
    expect(row.data).toEqual({ inviteId: inviteRow.id, role: 'member', via: 'cli' });
    for (const value of Object.values(row)) {
      expect(JSON.stringify(value)).not.toContain(token);
    }
  },
  TEST_TIMEOUT_MS,
);
