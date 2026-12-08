import { and, eq, gte, inArray, pursuits, sql, users, withUser } from '@hector/db';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { notificationSettingsFrom } from '../inbox/settings';
import { canQueue, type QueueRefusal, startOfLocalDay } from './limits';
import { pursuitSettingsFrom, readPursuitInstanceSettings } from './settings';

export interface QueuePursuitInput {
  title: string;
  goal: string;
  why: string;
  parentId?: string;
  depth: number;
}

export type QueuePursuitResult = { ok: true; id: string } | { ok: false; reason: QueueRefusal };

export async function queuePursuit(
  deps: Deps,
  user: UserContext,
  input: QueuePursuitInput,
): Promise<QueuePursuitResult> {
  const now = deps.clock.now();
  return withUser(deps.db.app, user, async (tx) => {
    const userRows = await tx
      .select({ settings: users.settings })
      .from(users)
      .where(eq(users.id, user.userId))
      .limit(1);
    const settings = userRows[0]?.settings ?? {};
    const dayStart = startOfLocalDay(now, notificationSettingsFrom(settings).timezone);
    const counts = await tx
      .select({
        queuedOrRunning: sql<number>`count(*) filter (where ${inArray(pursuits.status, ['queued', 'running'])})::int`,
        startedToday: sql<number>`count(*) filter (where ${gte(pursuits.createdAt, dayStart)})::int`,
      })
      .from(pursuits)
      .where(eq(pursuits.userId, user.userId));
    const decision = canQueue({
      settings: pursuitSettingsFrom(settings),
      instance: await readPursuitInstanceSettings(tx),
      queuedOrRunning: counts[0]?.queuedOrRunning ?? 0,
      startedToday: counts[0]?.startedToday ?? 0,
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
      })
      .returning({ id: pursuits.id });
    const row = rows[0];
    if (row === undefined) throw new Error('Pursuit insert returned no row');
    return { ok: true, id: row.id };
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
