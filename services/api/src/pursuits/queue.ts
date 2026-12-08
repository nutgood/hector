import { HttpError } from '@hector/core';
import { and, count, eq, gte, inArray, pursuits, sql, users, withUser } from '@hector/db';
import type { Pursuit } from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { notificationSettingsFrom } from '../inbox/settings';
import { canQueue, type QueueRefusal, startOfLocalDay } from './limits';
import { pursuitSettingsFrom, readPursuitInstanceSettings } from './settings';
import { toPursuit } from './store';

export interface QueuePursuitInput {
  title: string;
  goal: string;
  why: string;
  parentId?: string | null;
  depth: number;
  createdTainted?: boolean;
}

export type QueuePursuitResult = { ok: true; pursuit: Pursuit } | { ok: false; reason: QueueRefusal };

export async function queuePursuit(
  deps: Deps,
  user: UserContext,
  input: QueuePursuitInput,
): Promise<QueuePursuitResult> {
  const now = deps.clock.now();
  return withUser(deps.db.app, user, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`pursuit-queue:${user.userId}`}, 0))`);
    const userRows = await tx
      .select({ settings: users.settings })
      .from(users)
      .where(eq(users.id, user.userId))
      .limit(1);
    const settings = userRows[0]?.settings ?? {};
    const dayStart = startOfLocalDay(now, notificationSettingsFrom(settings).timezone);
    const [active] = await tx
      .select({ n: count() })
      .from(pursuits)
      .where(and(eq(pursuits.userId, user.userId), inArray(pursuits.status, ['queued', 'running'])));
    const [today] = await tx
      .select({ n: count() })
      .from(pursuits)
      .where(and(eq(pursuits.userId, user.userId), gte(pursuits.createdAt, dayStart)));
    const decision = canQueue({
      settings: pursuitSettingsFrom(settings),
      instance: await readPursuitInstanceSettings(tx),
      queuedOrRunning: active?.n ?? 0,
      startedToday: today?.n ?? 0,
      depth: input.depth,
    });
    if (!decision.ok) return decision;
    const rows = await tx
      .insert(pursuits)
      .values({
        userId: user.userId,
        title: input.title,
        goal: input.goal,
        why: input.why,
        parentId: input.parentId ?? null,
        depth: input.depth,
        createdTainted: input.createdTainted ?? false,
        createdAt: now,
      })
      .returning();
    const row = rows[0];
    if (row === undefined) throw new HttpError(500, 'internal', 'Pursuit insert returned no row');
    return { ok: true, pursuit: toPursuit(row) };
  });
}

export async function childDepth(deps: Deps, user: UserContext, parentId: string): Promise<number | null> {
  const rows = await withUser(deps.db.app, user, (tx) =>
    tx
      .select({ depth: pursuits.depth })
      .from(pursuits)
      .where(and(eq(pursuits.id, parentId), eq(pursuits.userId, user.userId)))
      .limit(1),
  );
  const parent = rows[0];
  return parent === undefined ? null : parent.depth + 1;
}
