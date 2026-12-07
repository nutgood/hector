import { sql } from 'drizzle-orm';
import type { Db, Tx } from './db';

export type Role = 'admin' | 'member';

export interface UserContext {
  userId: string;
  role: Role;
}

const uuidPattern = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export async function withUser<T>(db: Db, ctx: UserContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!uuidPattern.test(ctx.userId)) {
    throw new TypeError('UserContext.userId must be a UUID');
  }
  if (ctx.role !== 'admin' && ctx.role !== 'member') {
    throw new TypeError(`UserContext.role must be 'admin' or 'member'`);
  }
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('hector.user_id', ${ctx.userId}, true), set_config('hector.user_role', ${ctx.role}, true)`,
    );
    return fn(tx);
  });
}
