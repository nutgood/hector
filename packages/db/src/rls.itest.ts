import { afterAll, beforeAll, expect, test } from 'bun:test';
import { eq, sql } from 'drizzle-orm';
import { createDb } from './db';
import {
  auditEvents,
  devices,
  invites,
  passkeys,
  rateBuckets,
  recoveryCodes,
  sessionTokens,
  users,
  webauthnChallenges,
} from './schema';
import { createTestDatabase, type TestDatabase } from './testing';
import { type Role, type UserContext, withUser } from './with-user';

let td: TestDatabase;
let adminId = '';
let memberBId = '';
let memberCId = '';
let passkeyBId = '';
let passkeyCId = '';
let seedInviteId = '';
let auditActorAId = '';
let auditActorBId = '';
let auditActorCId = '';
let auditActorNullId = '';

const seedTime = new Date('2026-12-07T00:00:00.000Z');
const expiryTime = new Date('2026-12-21T00:00:00.000Z');

function one<T>(row: T | undefined): T {
  if (row === undefined) {
    throw new Error('expected exactly one row');
  }
  return row;
}

function errorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  const withCode = err as { code?: unknown; cause?: unknown };
  if (typeof withCode.code === 'string') {
    return withCode.code;
  }
  return errorCode(withCode.cause);
}

async function expectPgError(query: PromiseLike<unknown>, code: string): Promise<void> {
  let error: unknown;
  try {
    await query;
  } catch (err) {
    error = err;
  }
  if (error === undefined) {
    throw new Error(`expected Postgres error ${code}, but the query succeeded`);
  }
  expect(errorCode(error)).toBe(code);
}

function ctxAdmin(): UserContext {
  return { userId: adminId, role: 'admin' };
}

function ctxMemberB(): UserContext {
  return { userId: memberBId, role: 'member' };
}

beforeAll(async () => {
  td = await createTestDatabase();
  const [userA, userB, userC] = await td.auth
    .insert(users)
    .values([
      { displayName: 'Admin A', role: 'admin' },
      { displayName: 'Member B', role: 'member' },
      { displayName: 'Member C', role: 'member' },
    ])
    .returning();
  adminId = one(userA).id;
  memberBId = one(userB).id;
  memberCId = one(userC).id;
  for (const [userId, credentialId] of [
    [adminId, 'cred-a'],
    [memberBId, 'cred-b'],
    [memberCId, 'cred-c'],
  ] as const) {
    await td.auth.insert(passkeys).values({
      userId,
      credentialId,
      publicKey: new Uint8Array([1, 2, 3]),
      aaguid: '00000000-0000-0000-0000-000000000000',
      deviceType: 'multiDevice',
      backedUp: false,
      name: `Key ${credentialId}`,
    });
  }
  const [keyB] = await td.auth.select().from(passkeys).where(eq(passkeys.credentialId, 'cred-b'));
  const [keyC] = await td.auth.select().from(passkeys).where(eq(passkeys.credentialId, 'cred-c'));
  passkeyBId = one(keyB).id;
  passkeyCId = one(keyC).id;
  await td.auth.insert(devices).values(
    [memberBId, memberCId, adminId].map((userId, index) => ({
      userId,
      name: `Device ${index}`,
      client: 'web',
      createdIp: '10.0.0.1',
      createdAt: seedTime,
      expiresAt: expiryTime,
      lastSeenAt: seedTime,
      lastSeenIp: '10.0.0.1',
    })),
  );
  const [seedInvite] = await td.auth
    .insert(invites)
    .values({
      tokenHash: new Uint8Array([1, 1, 1]),
      name: 'Guest',
      role: 'member',
      createdBy: adminId,
      createdAt: seedTime,
      expiresAt: expiryTime,
    })
    .returning();
  seedInviteId = one(seedInvite).id;
  const audits = await td.auth
    .insert(auditEvents)
    .values([
      { at: seedTime, action: 'login', actorUserId: adminId, subjectUserId: memberBId },
      { at: seedTime, action: 'logout', actorUserId: memberBId, subjectUserId: memberCId },
      { at: seedTime, action: 'admin.invite', actorUserId: memberCId },
      { at: seedTime, action: 'recovery', subjectUserId: adminId },
    ])
    .returning();
  auditActorAId = one(audits[0]).id;
  auditActorBId = one(audits[1]).id;
  auditActorCId = one(audits[2]).id;
  auditActorNullId = one(audits[3]).id;
}, 60_000);

afterAll(async () => {
  await td.close();
});

const appReadable: Record<string, () => PromiseLike<readonly unknown[]>> = {
  users: () => td.app.select().from(users),
  passkeys: () => td.app.select().from(passkeys),
  devices: () => td.app.select().from(devices),
  invites: () => td.app.select().from(invites),
  audit_events: () => td.app.select().from(auditEvents),
};

for (const [name, query] of Object.entries(appReadable)) {
  test(`hector_app sees 0 rows in ${name} without withUser`, async () => {
    expect((await query()).length).toBe(0);
  });
}

test('a member sees only themselves in users', async () => {
  const rows = await withUser(td.app, ctxMemberB(), async (tx) => tx.select().from(users));
  expect(rows.map((row) => row.id)).toEqual([memberBId]);
});

test('the admin sees all users', async () => {
  const rows = await withUser(td.app, ctxAdmin(), async (tx) => tx.select().from(users));
  expect(rows.map((row) => row.id).sort()).toEqual([adminId, memberBId, memberCId].sort());
});

test('a member sees only their own passkeys and devices', async () => {
  const keys = await withUser(td.app, ctxMemberB(), async (tx) => tx.select().from(passkeys));
  expect(keys.map((row) => row.id)).toEqual([passkeyBId]);
  const ownDevices = await withUser(td.app, ctxMemberB(), async (tx) => tx.select().from(devices));
  expect(ownDevices.map((row) => row.userId)).toEqual([memberBId]);
});

test("a member's update and delete of another user's passkey affect 0 rows", async () => {
  const updated = await withUser(td.app, ctxMemberB(), async (tx) =>
    tx.update(passkeys).set({ name: 'stolen' }).where(eq(passkeys.id, passkeyCId)).returning(),
  );
  expect(updated.length).toBe(0);
  const deleted = await withUser(td.app, ctxMemberB(), async (tx) =>
    tx.delete(passkeys).where(eq(passkeys.id, passkeyCId)).returning(),
  );
  expect(deleted.length).toBe(0);
  const stillThere = await td.auth.select().from(passkeys).where(eq(passkeys.id, passkeyCId));
  expect(stillThere.length).toBe(1);
});

test('a member can rename their own passkey', async () => {
  const updated = await withUser(td.app, ctxMemberB(), async (tx) =>
    tx.update(passkeys).set({ name: 'My key' }).where(eq(passkeys.id, passkeyBId)).returning(),
  );
  expect(updated.length).toBe(1);
});

test('a member can update their own display_name', async () => {
  const updated = await withUser(td.app, ctxMemberB(), async (tx) =>
    tx
      .update(users)
      .set({ displayName: 'Member Bee' })
      .where(eq(users.id, memberBId))
      .returning({ displayName: users.displayName }),
  );
  expect(one(updated[0]).displayName).toBe('Member Bee');
});

test('a member cannot update the role column', async () => {
  await expectPgError(
    withUser(td.app, ctxMemberB(), async (tx) =>
      tx.update(users).set({ role: 'admin' }).where(eq(users.id, memberBId)),
    ),
    '42501',
  );
});

test('a member sees no invites and cannot insert one', async () => {
  const rows = await withUser(td.app, ctxMemberB(), async (tx) => tx.select().from(invites));
  expect(rows.length).toBe(0);
  await expectPgError(
    withUser(td.app, ctxMemberB(), async (tx) =>
      tx.insert(invites).values({
        tokenHash: new Uint8Array([2, 2, 2]),
        name: 'Sneaky',
        role: 'member',
        createdBy: memberBId,
        createdAt: seedTime,
        expiresAt: expiryTime,
      }),
    ),
    '42501',
  );
});

test('the admin sees invites and can only insert them on their own behalf', async () => {
  const rows = await withUser(td.app, ctxAdmin(), async (tx) => tx.select().from(invites));
  expect(rows.map((row) => row.id)).toEqual([seedInviteId]);
  const inserted = await withUser(td.app, ctxAdmin(), async (tx) =>
    tx
      .insert(invites)
      .values({
        tokenHash: new Uint8Array([3, 3, 3]),
        name: 'Guest 2',
        role: 'member',
        createdBy: adminId,
        createdAt: seedTime,
        expiresAt: expiryTime,
      })
      .returning({ id: invites.id }),
  );
  expect(inserted.length).toBe(1);
  await expectPgError(
    withUser(td.app, ctxAdmin(), async (tx) =>
      tx.insert(invites).values({
        tokenHash: new Uint8Array([4, 4, 4]),
        name: 'Impostor',
        role: 'member',
        createdBy: memberBId,
        createdAt: seedTime,
        expiresAt: expiryTime,
      }),
    ),
    '42501',
  );
});

test('a member sees only audit events where they are actor or subject', async () => {
  const rows = await withUser(td.app, ctxMemberB(), async (tx) => tx.select().from(auditEvents));
  expect(rows.map((row) => row.id).sort()).toEqual([auditActorAId, auditActorBId].sort());
});

test('the admin sees all audit events', async () => {
  const rows = await withUser(td.app, ctxAdmin(), async (tx) => tx.select().from(auditEvents));
  expect(rows.map((row) => row.id).sort()).toEqual(
    [auditActorAId, auditActorBId, auditActorCId, auditActorNullId].sort(),
  );
});

const appDenied: Record<string, () => PromiseLike<unknown>> = {
  session_tokens: () => td.app.select().from(sessionTokens),
  recovery_codes: () => td.app.select().from(recoveryCodes),
  webauthn_challenges: () => td.app.select().from(webauthnChallenges),
  rate_buckets: () => td.app.select().from(rateBuckets),
};

for (const [name, query] of Object.entries(appDenied)) {
  test(`hector_app cannot select ${name}`, async () => {
    await expectPgError(query(), '42501');
  });
}

const authReadable: Record<string, () => PromiseLike<readonly unknown[]>> = {
  users: () => td.auth.select().from(users),
  passkeys: () => td.auth.select().from(passkeys),
  recovery_codes: () => td.auth.select().from(recoveryCodes),
  devices: () => td.auth.select().from(devices),
  session_tokens: () => td.auth.select().from(sessionTokens),
  invites: () => td.auth.select().from(invites),
  webauthn_challenges: () => td.auth.select().from(webauthnChallenges),
  rate_buckets: () => td.auth.select().from(rateBuckets),
  audit_events: () => td.auth.select().from(auditEvents),
};

for (const [name, query] of Object.entries(authReadable)) {
  test(`the auth pool can select ${name}`, async () => {
    expect(Array.isArray(await query())).toBe(true);
  });
}

test('the auth pool cannot update or delete audit events', async () => {
  await expectPgError(
    td.auth.update(auditEvents).set({ action: 'tampered' }).where(eq(auditEvents.id, auditActorAId)),
    '42501',
  );
  await expectPgError(td.auth.delete(auditEvents).where(eq(auditEvents.id, auditActorAId)), '42501');
});

test('withUser rejects a non-UUID userId and an unknown role', async () => {
  let badUserIdError: unknown;
  try {
    await withUser(td.app, { userId: 'not-a-uuid', role: 'member' }, async () => undefined);
  } catch (err) {
    badUserIdError = err;
  }
  expect(badUserIdError).toBeInstanceOf(TypeError);

  let badRoleError: unknown;
  try {
    await withUser(td.app, { userId: memberBId, role: 'root' as unknown as Role }, async () => undefined);
  } catch (err) {
    badRoleError = err;
  }
  expect(badRoleError).toBeInstanceOf(TypeError);
});

test('an error in withUser rolls back and does not leak settings to the next query', async () => {
  const single = createDb(td.appUrl, 1);
  try {
    const before = await td.auth.select().from(invites);
    let thrown: unknown;
    try {
      await withUser(single.db, { userId: adminId, role: 'admin' }, async (tx) => {
        await tx.insert(invites).values({
          tokenHash: new Uint8Array([9, 9, 9]),
          name: 'Ghost',
          role: 'member',
          createdBy: adminId,
          createdAt: seedTime,
          expiresAt: expiryTime,
        });
        throw new Error('rollback please');
      });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('rollback please');
    const after = await td.auth.select().from(invites);
    expect(after.length).toBe(before.length);
    const settings = await single.db.execute<{ uid: string | null }>(
      sql`select current_setting('hector.user_id', true) as uid`,
    );
    expect(one(settings[0]).uid ?? '').toBe('');
  } finally {
    await single.close();
  }
});
