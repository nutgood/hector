import type { Db } from './db';

export interface SessionAdvisoryLock {
  release(): Promise<void>;
}

export async function tryAdvisorySessionLock(db: Db, key: string): Promise<SessionAdvisoryLock | null> {
  const reserved = await db.$client.reserve();
  try {
    const rows = await reserved<
      { locked: boolean }[]
    >`select pg_try_advisory_lock(hashtextextended(${key}, 0)) as locked`;
    if (rows[0]?.locked !== true) {
      reserved.release();
      return null;
    }
    return {
      async release() {
        try {
          await reserved`select pg_advisory_unlock(hashtextextended(${key}, 0))`;
        } finally {
          reserved.release();
        }
      },
    };
  } catch (err) {
    reserved.release();
    throw err;
  }
}
