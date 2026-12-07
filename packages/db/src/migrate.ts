import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate as runMigrations } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from './schema';

export const MIGRATION_LOCK_KEY = 7346721;

export function defaultMigrationsDir(): string {
  return join(import.meta.dir, '..', 'migrations');
}

export async function migrate(opts: { url: string; migrationsDir?: string }): Promise<void> {
  const client = postgres(opts.url, { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema });
  let locked = false;
  try {
    await db.execute(sql`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
    locked = true;
    await runMigrations(db, { migrationsFolder: opts.migrationsDir ?? defaultMigrationsDir() });
  } finally {
    if (locked) {
      await db.execute(sql`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`).catch(() => {});
    }
    await client.end({ timeout: 5 });
  }
}
