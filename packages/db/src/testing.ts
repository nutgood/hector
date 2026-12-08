import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { createDb, type Db } from './db';
import { migrate } from './migrate';

export interface TestDatabase {
  name: string;
  ownerUrl: string;
  appUrl: string;
  authUrl: string;
  app: Db;
  auth: Db;
  close(): Promise<void>;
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

function roleUrl(adminUrl: string, role: string, database: string): string {
  const url = new URL(adminUrl);
  url.username = role;
  url.password = 'hector';
  url.pathname = `/${database}`;
  return url.toString();
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const adminUrl = process.env.HECTOR_TEST_ADMIN_URL;
  if (!adminUrl) {
    throw new Error('HECTOR_TEST_ADMIN_URL is required for integration tests');
  }
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    for (const role of ['hector_owner', 'hector_app', 'hector_auth']) {
      try {
        await admin.unsafe(`create role ${role} login password 'hector'`);
      } catch (err) {
        const code = errorCode(err);
        if (code !== '42710' && code !== '23505') {
          throw err;
        }
      }
    }
    const name = `hector_test_${randomBytes(8).toString('hex')}`;
    await admin.unsafe(`create database ${name} owner hector_owner`);
    const adminDbUrl = new URL(adminUrl);
    adminDbUrl.pathname = `/${name}`;
    const adminDb = postgres(adminDbUrl.toString(), { max: 1, onnotice: () => {} });
    try {
      await adminDb.unsafe('create extension if not exists vector');
    } finally {
      await adminDb.end({ timeout: 5 });
    }
    const ownerUrl = roleUrl(adminUrl, 'hector_owner', name);
    const appUrl = roleUrl(adminUrl, 'hector_app', name);
    const authUrl = roleUrl(adminUrl, 'hector_auth', name);
    await migrate({ url: ownerUrl });
    const app = createDb(appUrl, 5);
    const auth = createDb(authUrl, 5);
    let closed = false;
    return {
      name,
      ownerUrl,
      appUrl,
      authUrl,
      app: app.db,
      auth: auth.db,
      close: async () => {
        if (closed) {
          return;
        }
        closed = true;
        await app.close();
        await auth.close();
        try {
          await admin.unsafe(`drop database ${name} with (force)`);
        } catch (err) {
          if (errorCode(err) !== '3D000') {
            throw err;
          }
        }
        await admin.end({ timeout: 5 });
      },
    };
  } catch (err) {
    await admin.end({ timeout: 5 });
    throw err;
  }
}
