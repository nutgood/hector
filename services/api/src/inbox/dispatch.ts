import {
  and,
  asc,
  devices,
  eq,
  gt,
  gte,
  inArray,
  inboxItems,
  isNull,
  lte,
  ne,
  pushTargets,
  sql,
  type Tx,
  users,
  withUser,
} from '@hector/db';
import { InboxPriority, type InboxWsEvent, type NotificationSettings, WebPushSubscription } from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { decideDelivery, isQuietTime, latestDigestTime, localDayKey } from './delivery';
import { renderDigest } from './digest';
import { type PushResult, type PushTarget, pushMessage } from './push';
import { notificationSettingsFrom } from './settings';

const BUDGET_LOOKBACK_MS = 26 * 60 * 60 * 1000;

interface PushableItem {
  id: string;
  priority: InboxPriority;
}

interface ClaimedPush extends PushableItem {
  pushedAt: Date;
}

type PushTargetRow = typeof pushTargets.$inferSelect;

async function lockUserDelivery(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`inbox-delivery:${userId}`}, 0))`);
}

async function loadSettings(tx: Tx, userId: string): Promise<NotificationSettings> {
  const rows = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  return notificationSettingsFrom(rows[0]?.settings ?? {});
}

async function unpromptedPushesToday(tx: Tx, settings: NotificationSettings, now: Date): Promise<number> {
  const rows = await tx
    .select({ pushedAt: inboxItems.pushedAt })
    .from(inboxItems)
    .where(
      and(
        gte(inboxItems.pushedAt, new Date(now.getTime() - BUDGET_LOOKBACK_MS)),
        ne(inboxItems.priority, 'blocker'),
        ne(inboxItems.kind, 'digest'),
      ),
    );
  const today = localDayKey(settings.timezone, now);
  return rows.filter((row) => row.pushedAt !== null && localDayKey(settings.timezone, row.pushedAt) === today).length;
}

async function decideNewItem(tx: Tx, user: UserContext, itemId: string, now: Date): Promise<ClaimedPush | null> {
  await lockUserDelivery(tx, user.userId);
  const rows = await tx
    .select({ priority: inboxItems.priority })
    .from(inboxItems)
    .where(
      and(
        eq(inboxItems.id, itemId),
        isNull(inboxItems.pushedAt),
        isNull(inboxItems.digestId),
        isNull(inboxItems.archivedAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (row === undefined) return null;
  const priority = InboxPriority.parse(row.priority);
  const settings = await loadSettings(tx, user.userId);
  const state = { unpromptedPushesToday: await unpromptedPushesToday(tx, settings, now) };
  if (decideDelivery({ priority }, settings, state, now).kind !== 'push-now') return null;
  const claimed = await tx
    .update(inboxItems)
    .set({ pushedAt: now })
    .where(and(eq(inboxItems.id, itemId), isNull(inboxItems.pushedAt), isNull(inboxItems.digestId)))
    .returning({ id: inboxItems.id });
  return claimed.length === 0 ? null : { id: itemId, priority, pushedAt: now };
}

function toPushTarget(row: PushTargetRow): PushTarget | null {
  if (row.kind === 'expo' && row.token !== null) return { id: row.id, kind: 'expo', token: row.token };
  if (row.kind === 'webpush') {
    const subscription = WebPushSubscription.safeParse(row.subscription);
    if (subscription.success) return { id: row.id, kind: 'webpush', subscription: subscription.data };
  }
  return null;
}

async function sendToTarget(deps: Deps, row: PushTargetRow, item: PushableItem): Promise<PushResult> {
  const target = toPushTarget(row);
  if (target === null) return 'gone';
  const transport = deps.push?.[target.kind];
  if (transport === undefined) return 'failed';
  try {
    return await transport.send(target, pushMessage(item.id, item.priority));
  } catch (err) {
    const reason = err instanceof Error ? err.name : 'unknown';
    deps.logger.warn({ targetId: row.id, kind: row.kind, reason }, 'push send failed');
    return 'failed';
  }
}

async function activePushTargets(tx: Tx, userId: string, now: Date): Promise<PushTargetRow[]> {
  const rows = await tx
    .select()
    .from(pushTargets)
    .innerJoin(devices, eq(devices.id, pushTargets.deviceId))
    .where(and(eq(pushTargets.userId, userId), isNull(devices.revokedAt), gt(devices.expiresAt, now)));
  return rows.map((row) => row.push_targets);
}

export async function sendPush(deps: Deps, user: UserContext, item: PushableItem): Promise<{ allFailed: boolean }> {
  const rows = await withUser(deps.db.app, user, (tx) => activePushTargets(tx, user.userId, deps.clock.now()));
  const outcomes = await Promise.all(rows.map((row) => sendToTarget(deps, row, item)));
  const allFailed = outcomes.includes('failed') && !outcomes.includes('sent');
  const gone = rows.filter((_, index) => outcomes[index] === 'gone').map((row) => row.id);
  if (gone.length > 0) {
    await withUser(deps.db.app, user, (tx) => tx.delete(pushTargets).where(inArray(pushTargets.id, gone)));
    deps.logger.info({ userId: user.userId, removed: gone.length }, 'removed gone push targets');
  }
  return { allFailed };
}

async function unclaimPush(deps: Deps, user: UserContext, item: ClaimedPush): Promise<void> {
  await withUser(deps.db.app, user, (tx) =>
    tx
      .update(inboxItems)
      .set({ pushedAt: null })
      .where(and(eq(inboxItems.id, item.id), eq(inboxItems.pushedAt, item.pushedAt))),
  );
}

function announce(deps: Deps, user: UserContext, item: PushableItem): void {
  const event: InboxWsEvent = { type: 'inbox', itemId: item.id, priority: item.priority };
  deps.wsHub.sendToUser(user.userId, event);
}

export async function deliverNewItem(deps: Deps, user: UserContext, itemId: string): Promise<void> {
  try {
    const now = deps.clock.now();
    const item = await withUser(deps.db.app, user, (tx) => decideNewItem(tx, user, itemId, now));
    if (item === null) return;
    announce(deps, user, item);
    const { allFailed } = await sendPush(deps, user, item);
    if (allFailed) await unclaimPush(deps, user, item);
  } catch (err) {
    deps.logger.error({ err, itemId }, 'inbox delivery failed');
  }
}

async function claimHeldBlockers(tx: Tx, user: UserContext, now: Date): Promise<PushableItem | null> {
  await lockUserDelivery(tx, user.userId);
  const settings = await loadSettings(tx, user.userId);
  if (isQuietTime(settings, now)) return null;
  const claimed = await tx
    .update(inboxItems)
    .set({ pushedAt: now })
    .where(
      and(
        eq(inboxItems.priority, 'blocker'),
        isNull(inboxItems.pushedAt),
        isNull(inboxItems.readAt),
        isNull(inboxItems.archivedAt),
      ),
    )
    .returning({ id: inboxItems.id, createdAt: inboxItems.createdAt });
  const newest = claimed.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return newest === undefined ? null : { id: newest.id, priority: 'blocker' };
}

export async function releaseHeldBlockers(deps: Deps, user: UserContext): Promise<void> {
  const now = deps.clock.now();
  const item = await withUser(deps.db.app, user, (tx) => claimHeldBlockers(tx, user, now));
  if (item === null) return;
  announce(deps, user, item);
  await sendPush(deps, user, item);
}

async function createDigest(tx: Tx, user: UserContext, now: Date): Promise<PushableItem | null> {
  await lockUserDelivery(tx, user.userId);
  const settings = await loadSettings(tx, user.userId);
  if (isQuietTime(settings, now)) return null;
  const slot = latestDigestTime(settings, now);
  if (slot === null) return null;
  const items = await tx
    .select({ id: inboxItems.id, title: inboxItems.title, kind: inboxItems.kind, createdAt: inboxItems.createdAt })
    .from(inboxItems)
    .where(
      and(
        ne(inboxItems.kind, 'digest'),
        ne(inboxItems.priority, 'blocker'),
        isNull(inboxItems.digestId),
        isNull(inboxItems.pushedAt),
        isNull(inboxItems.readAt),
        isNull(inboxItems.archivedAt),
        lte(inboxItems.createdAt, slot),
      ),
    )
    .orderBy(asc(inboxItems.createdAt));
  if (items.length === 0) return null;
  const digest = renderDigest(items, settings.timezone, slot);
  const inserted = await tx
    .insert(inboxItems)
    .values({
      userId: user.userId,
      kind: 'digest',
      priority: 'normal',
      title: digest.title,
      body: digest.body,
      createdAt: slot,
      pushedAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: inboxItems.id });
  const created = inserted[0];
  if (created === undefined) return null;
  await tx
    .update(inboxItems)
    .set({ digestId: created.id })
    .where(
      and(
        inArray(
          inboxItems.id,
          items.map((item) => item.id),
        ),
        isNull(inboxItems.digestId),
      ),
    );
  return { id: created.id, priority: 'normal' };
}

export async function deliverDigest(deps: Deps, user: UserContext): Promise<void> {
  const now = deps.clock.now();
  const digest = await withUser(deps.db.app, user, (tx) => createDigest(tx, user, now));
  if (digest === null) return;
  announce(deps, user, digest);
  await sendPush(deps, user, digest);
}
