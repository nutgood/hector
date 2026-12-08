import { afterAll, beforeAll, expect, test } from 'bun:test';
import { eq, runners, users, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { hashToken } from '../auth/tokens';
import { approvePairing, pollPairing, startPairing } from './store';

let td: TestDatabase;
let ownerId: string;
let memberId: string;
const now = new Date('2026-12-07T00:00:00Z');

beforeAll(async () => {
  td = await createTestDatabase();
  const rows = await td.auth
    .insert(users)
    .values([
      { displayName: 'Owner', role: 'admin' },
      { displayName: 'Member', role: 'member' },
    ])
    .returning({ id: users.id });
  const owner = rows[0];
  const member = rows[1];
  if (owner === undefined || member === undefined) throw new Error('missing users');
  ownerId = owner.id;
  memberId = member.id;
}, 60_000);

afterAll(async () => {
  await td.close();
});

test('pairing is approved and the token is returned only once', async () => {
  const pairing = await startPairing(td.auth, { name: 'Laptop', platform: 'linux', capabilities: ['shell'], now });
  const poll = { pairingId: pairing.pairingId, pollSecret: pairing.pollSecret, now };
  expect(await pollPairing(td.auth, poll)).toEqual({ status: 'pending' });
  const runnerId = await approvePairing(td.auth, { userCode: pairing.userCode, userId: ownerId, now });
  if (runnerId === null) throw new Error('pairing approval failed');
  const result = await pollPairing(td.auth, poll);
  expect(result?.status).toBe('approved');
  if (result?.status !== 'approved') throw new Error('pairing not approved');
  expect(result.runnerId).toBe(runnerId);
  const stored = await td.auth
    .select({ tokenHash: runners.tokenHash })
    .from(runners)
    .where(eq(runners.id, result.runnerId));
  expect(stored[0]?.tokenHash).toEqual(hashToken(result.token));
  expect(await pollPairing(td.auth, poll)).toBeNull();
  expect(await approvePairing(td.auth, { userCode: pairing.userCode, userId: ownerId, now })).toBeNull();
});

test('expired pairing is rejected', async () => {
  const pairing = await startPairing(td.auth, { name: 'Laptop', platform: 'linux', capabilities: [], now });
  const expired = new Date(now.getTime() + 600_000);
  expect(await approvePairing(td.auth, { userCode: pairing.userCode, userId: ownerId, now: expired })).toBeNull();
  expect(
    await pollPairing(td.auth, { pairingId: pairing.pairingId, pollSecret: pairing.pollSecret, now: expired }),
  ).toBeNull();
});

test('shared runners are readable but not writable by another user', async () => {
  const [runner] = await td.auth
    .insert(runners)
    .values({ ownerId, name: 'Private', platform: 'linux', kind: 'personal', tokenHash: hashToken('private') })
    .returning({ id: runners.id });
  if (runner === undefined) throw new Error('runner missing');
  const member = { userId: memberId, role: 'member' as const };
  const select = () =>
    withUser(td.app, member, (tx) => tx.select({ id: runners.id }).from(runners).where(eq(runners.id, runner.id)));
  expect(await select()).toHaveLength(0);
  await td.auth.update(runners).set({ sharedWithHousehold: true }).where(eq(runners.id, runner.id));
  expect(await select()).toHaveLength(1);
  const changed = await withUser(td.app, member, (tx) =>
    tx.update(runners).set({ name: 'Changed' }).where(eq(runners.id, runner.id)).returning({ id: runners.id }),
  );
  expect(changed).toHaveLength(0);
});
