import { type Db, passkeys, users } from '@hector/db';
import type { ClientKind, Role } from '@hector/protocol';
import { createDeviceSession, type IssuedSession } from './auth/store';

export interface SeedUserOptions {
  role: Role;
  status?: 'active' | 'disabled';
  displayName?: string;
  email?: string | null;
}

export async function seedUser(auth: Db, opts: SeedUserOptions): Promise<string> {
  const rows = await auth
    .insert(users)
    .values({
      displayName: opts.displayName ?? 'Seed User',
      email: opts.email === undefined ? null : opts.email,
      role: opts.role,
      status: opts.status ?? 'active',
    })
    .returning({ id: users.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error('user insert returned no row');
  }
  return row.id;
}

export interface SeedPasskeyOptions {
  userId: string;
  name?: string;
  credentialId?: string;
  createdAt?: Date;
}

export async function seedPasskey(auth: Db, opts: SeedPasskeyOptions): Promise<string> {
  const rows = await auth
    .insert(passkeys)
    .values({
      userId: opts.userId,
      credentialId: opts.credentialId ?? `cred-${crypto.randomUUID()}`,
      publicKey: new Uint8Array([0x01, 0x02, 0x03]),
      aaguid: '00000000-0000-0000-0000-000000000000',
      deviceType: 'singleDevice',
      backedUp: false,
      name: opts.name ?? 'Passkey',
      createdAt: opts.createdAt ?? new Date(),
    })
    .returning({ id: passkeys.id });
  const row = rows[0];
  if (row === undefined) {
    throw new Error('passkey insert returned no row');
  }
  return row.id;
}

export interface SeedSessionOptions {
  userId: string;
  now: Date;
  client?: ClientKind;
  name?: string;
  ip?: string;
  userAgent?: string;
}

export async function seedSession(auth: Db, opts: SeedSessionOptions): Promise<IssuedSession> {
  return createDeviceSession(auth, {
    userId: opts.userId,
    name: opts.name ?? 'Seed device',
    client: opts.client ?? 'native',
    userAgent: opts.userAgent ?? 'seed-agent',
    ip: opts.ip ?? '203.0.113.5',
    now: opts.now,
  });
}
