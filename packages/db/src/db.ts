import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

function connect(url: string, max: number) {
  const client = postgres(url, { max, onnotice: () => {} });
  return { db: drizzle(client, { schema }), close: () => client.end({ timeout: 5 }) };
}

export type Db = ReturnType<typeof connect>['db'];
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface Pools {
  app: Db;
  auth: Db;
  close(): Promise<void>;
}

export function createDb(url: string, max: number): { db: Db; close(): Promise<void> } {
  return connect(url, max);
}

export function createPools(opts: { appUrl: string; authUrl: string; max: number }): Pools {
  const app = createDb(opts.appUrl, opts.max);
  const auth = createDb(opts.authUrl, opts.max);
  return {
    app: app.db,
    auth: auth.db,
    close: async () => {
      await app.close();
      await auth.close();
    },
  };
}

export async function ping(db: Db, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('ping timed out')), timeoutMs);
  });
  try {
    await Promise.race([db.execute(sql`select 1`), timeout]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
