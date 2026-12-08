import { afterAll, beforeAll, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import postgres from 'postgres';
import { migrate } from './migrate';
import { auditEvents } from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

type AdminClient = ReturnType<typeof postgres>;

let td: TestDatabase;

function errorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  const withCode = err as { code?: unknown };
  return typeof withCode.code === 'string' ? withCode.code : undefined;
}

async function dropDatabaseAndEnd(admin: AdminClient, name: string): Promise<void> {
  try {
    await admin.unsafe(`drop database ${name} with (force)`);
  } catch (err) {
    if (errorCode(err) !== '3D000') {
      throw err;
    }
  }
  await admin.end({ timeout: 5 });
}

beforeAll(async () => {
  td = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await td.close();
});

test('running migrate again on a migrated database is a no-op', async () => {
  await migrate({ url: td.ownerUrl });
  await td.auth.insert(auditEvents).values({ at: new Date(), action: 'migrate.marker' });
  await migrate({ url: td.ownerUrl });
  const rows = await td.auth.select().from(auditEvents).where(eq(auditEvents.action, 'migrate.marker'));
  expect(rows.length).toBe(1);
});

test('three concurrent migrate calls succeed on a fresh database', async () => {
  const adminUrl = process.env.HECTOR_TEST_ADMIN_URL;
  if (!adminUrl) {
    throw new Error('HECTOR_TEST_ADMIN_URL is required for integration tests');
  }
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  const name = `hector_fresh_${randomBytes(8).toString('hex')}`;
  const owner = new URL(adminUrl);
  owner.username = 'hector_owner';
  owner.password = 'hector';
  owner.pathname = `/${name}`;
  const ownerUrl = owner.toString();
  const freshAdmin = new URL(adminUrl);
  freshAdmin.pathname = `/${name}`;
  try {
    await admin.unsafe(`create database ${name} owner hector_owner`);
    const extension = postgres(freshAdmin.toString(), { max: 1, onnotice: () => {} });
    try {
      await extension.unsafe('create extension if not exists vector');
    } finally {
      await extension.end({ timeout: 5 });
    }
    await Promise.all([migrate({ url: ownerUrl }), migrate({ url: ownerUrl }), migrate({ url: ownerUrl })]);
    const fresh = postgres(ownerUrl, { max: 1, onnotice: () => {} });
    try {
      const rows = await fresh`select count(*)::int as n from public.users`;
      expect(rows[0]?.n).toBe(0);
    } finally {
      await fresh.end({ timeout: 5 });
    }
  } finally {
    await dropDatabaseAndEnd(admin, name);
  }
}, 60_000);

test('runtime roles do not bypass row level security', async () => {
  const rows = await td.auth.execute<{ rolname: string; rolbypassrls: boolean }>(
    sql`select rolname, rolbypassrls from pg_roles where rolname in ('hector_app', 'hector_auth')`,
  );
  expect(rows.map((row) => row.rolname).sort()).toEqual(['hector_app', 'hector_auth']);
  for (const row of rows) {
    expect(row.rolbypassrls).toBe(false);
  }
});

test('every table in public has row level security enabled', async () => {
  const rows = await td.auth.execute<{ relname: string; relrowsecurity: boolean }>(
    sql`select c.relname::text as relname, c.relrowsecurity
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
        order by c.relname`,
  );
  expect(rows.map((row) => row.relname)).toEqual([
    'approvals',
    'attachments',
    'audit_events',
    'devices',
    'egress_tokens',
    'inbox_items',
    'instance_settings',
    'integration_installs',
    'integration_versions',
    'integrations',
    'invites',
    'jobs',
    'memory_chunks',
    'memory_files',
    'memory_versions',
    'messages',
    'native_codes',
    'oauth_states',
    'passkeys',
    'providers',
    'pursuits',
    'push_targets',
    'rate_buckets',
    'recovery_codes',
    'runner_pairings',
    'runners',
    'secrets',
    'session_tokens',
    'threads',
    'users',
    'webauthn_challenges',
  ]);
  for (const row of rows) {
    expect(row.relrowsecurity).toBe(true);
  }
});
