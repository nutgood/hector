import { HttpError } from '@hector/core';
import { and, asc, count, eq, inboxItems, jobs, ne, sql, type Tx, users } from '@hector/db';
import { type Job, type JobCreate, JobKind, type JobPatch } from '@hector/protocol';
import { describeSchedule, nextFire, validateSchedule } from './schedule';
import { notificationSettingsFrom } from './settings';

type JobRow = typeof jobs.$inferSelect;
type JobTiming = Pick<JobRow, 'kind' | 'schedule' | 'timezone' | 'everyMinutes' | 'enabled'>;

const MINUTE_MS = 60 * 1000;
export const MAX_JOBS_PER_USER = 50;
export const HEARTBEAT_TITLE = 'Heartbeat';
const CRON_ONLY_FIELDS = ['prompt', 'schedule', 'timezone'] as const;
const WATCH_ONLY_FIELDS = ['url', 'condition', 'everyMinutes'] as const;
const TIMING_FIELDS = ['schedule', 'timezone', 'enabled', 'everyMinutes'] as const;

export function toJob(row: JobRow): Job {
  return {
    id: row.id,
    kind: JobKind.parse(row.kind),
    title: row.title,
    prompt: row.prompt,
    schedule: row.schedule,
    timezone: row.timezone,
    url: row.url,
    condition: row.condition,
    everyMinutes: row.everyMinutes,
    silent: row.silent,
    enabled: row.enabled,
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    runningSince: row.runningSince?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function nextRunFor(job: JobTiming, now: Date): Date | null {
  if (!job.enabled) return null;
  if (job.kind === 'cron') return job.schedule === null ? null : nextFire(job.schedule, job.timezone, now);
  return job.everyMinutes === null ? null : new Date(now.getTime() + job.everyMinutes * MINUTE_MS);
}

export function describeJobSchedule(job: Job): string {
  if (job.kind === 'cron' && job.schedule !== null) return describeSchedule(job.schedule, job.timezone);
  if (job.kind === 'watch') return `checks every ${job.everyMinutes ?? 0} minutes`;
  return job.kind;
}

function assertSchedule(schedule: string, timezone: string, now: Date): void {
  const result = validateSchedule(schedule, timezone, now);
  if (!result.ok) throw new HttpError(400, 'validation_failed', result.reason);
}

async function userTimezone(tx: Tx, userId: string): Promise<string> {
  const rows = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  return notificationSettingsFrom(rows[0]?.settings ?? {}).timezone;
}

async function insertJob(tx: Tx, values: typeof jobs.$inferInsert): Promise<Job> {
  const rows = await tx.insert(jobs).values(values).returning();
  const row = rows[0];
  if (row === undefined) throw new HttpError(500, 'internal', 'Job insert returned no row');
  return toJob(row);
}

async function assertJobCapacity(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`jobs-create:${userId}`}, 0))`);
  const rows = await tx
    .select({ total: count() })
    .from(jobs)
    .where(and(eq(jobs.userId, userId), ne(jobs.kind, 'heartbeat')));
  if ((rows[0]?.total ?? 0) >= MAX_JOBS_PER_USER) {
    throw new HttpError(409, 'conflict', `You can have at most ${MAX_JOBS_PER_USER} jobs; delete one first`);
  }
}

export async function createJob(
  tx: Tx,
  userId: string,
  input: JobCreate,
  now: Date,
  createdTainted = false,
): Promise<Job> {
  await assertJobCapacity(tx, userId);
  if (input.kind === 'cron') {
    const timezone = input.timezone ?? (await userTimezone(tx, userId));
    assertSchedule(input.schedule, timezone, now);
    const timing = { kind: 'cron', schedule: input.schedule, timezone, everyMinutes: null, enabled: input.enabled };
    return insertJob(tx, {
      userId,
      title: input.title,
      prompt: input.prompt,
      silent: input.silent,
      createdTainted,
      ...timing,
      nextRunAt: nextRunFor(timing, now),
    });
  }
  const timing = {
    kind: 'watch',
    schedule: null,
    timezone: 'UTC',
    everyMinutes: input.everyMinutes,
    enabled: input.enabled,
  };
  return insertJob(tx, {
    userId,
    title: input.title,
    url: input.url,
    condition: input.condition,
    silent: input.silent,
    createdTainted,
    ...timing,
    nextRunAt: nextRunFor(timing, now),
  });
}

export async function listJobs(tx: Tx): Promise<Job[]> {
  const rows = await tx.select().from(jobs).orderBy(asc(jobs.createdAt), asc(jobs.id));
  return rows.map(toJob);
}

async function editableJob(tx: Tx, id: string): Promise<JobRow> {
  const rows = await tx.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  const row = rows[0];
  if (row === undefined) throw new HttpError(404, 'not_found', 'Job not found');
  if (row.kind === 'heartbeat') throw new HttpError(400, 'bad_request', 'The heartbeat is managed in settings');
  return row;
}

function assertFieldsFit(kind: string, patch: JobPatch): void {
  const foreign = kind === 'cron' ? WATCH_ONLY_FIELDS : CRON_ONLY_FIELDS;
  const misplaced = foreign.filter((field) => patch[field] !== undefined);
  if (misplaced.length > 0) {
    throw new HttpError(400, 'validation_failed', `Not valid for a ${kind} job: ${misplaced.join(', ')}`);
  }
}

export async function patchJob(tx: Tx, id: string, patch: JobPatch, now: Date): Promise<Job> {
  const row = await editableJob(tx, id);
  assertFieldsFit(row.kind, patch);
  const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
  const merged: JobRow = { ...row, ...changes };
  if (merged.kind === 'cron' && (patch.schedule !== undefined || patch.timezone !== undefined)) {
    assertSchedule(merged.schedule ?? '', merged.timezone, now);
  }
  const retimed = TIMING_FIELDS.some((field) => patch[field] !== undefined);
  const retargeted = patch.url !== undefined || patch.condition !== undefined;
  const rows = await tx
    .update(jobs)
    .set({
      ...changes,
      updatedAt: now,
      ...(retimed ? { nextRunAt: nextRunFor(merged, now) } : {}),
      ...(retargeted ? { lastHash: null } : {}),
      ...(patch.prompt !== undefined ? { createdTainted: false } : {}),
    })
    .where(eq(jobs.id, id))
    .returning();
  const updated = rows[0];
  if (updated === undefined) throw new HttpError(404, 'not_found', 'Job not found');
  return toJob(updated);
}

export async function deleteJob(tx: Tx, id: string): Promise<void> {
  await editableJob(tx, id);
  await tx.delete(jobs).where(eq(jobs.id, id));
}

export async function markJobDue(tx: Tx, id: string, now: Date): Promise<void> {
  const rows = await tx.select({ enabled: jobs.enabled }).from(jobs).where(eq(jobs.id, id)).limit(1);
  const row = rows[0];
  if (row === undefined) throw new HttpError(404, 'not_found', 'Job not found');
  if (!row.enabled) throw new HttpError(409, 'conflict', 'Enable the job before running it');
  await tx.update(jobs).set({ nextRunAt: now, updatedAt: now }).where(eq(jobs.id, id));
}

export async function postJobConfirmation(tx: Tx, userId: string, job: Job, threadId: string | null): Promise<string> {
  const rows = await tx
    .insert(inboxItems)
    .values({
      userId,
      kind: 'system',
      title: `I set up '${job.title}' (${describeJobSchedule(job)})`,
      jobId: job.id,
      threadId,
      priority: 'normal',
    })
    .returning({ id: inboxItems.id });
  const row = rows[0];
  if (row === undefined) throw new HttpError(500, 'internal', 'Inbox insert returned no row');
  return row.id;
}

export function heartbeatJobValues(userId: string, hours: number, now: Date): typeof jobs.$inferInsert {
  const timing = {
    kind: 'heartbeat',
    schedule: null,
    timezone: 'UTC',
    everyMinutes: hours > 0 ? hours * 60 : null,
    enabled: hours > 0,
  };
  return { userId, title: HEARTBEAT_TITLE, silent: true, ...timing, nextRunAt: nextRunFor(timing, now) };
}

export async function syncHeartbeat(tx: Tx, userId: string, hours: number, now: Date): Promise<void> {
  const values = heartbeatJobValues(userId, hours, now);
  await tx
    .insert(jobs)
    .values(values)
    .onConflictDoUpdate({
      target: jobs.userId,
      targetWhere: sql`${jobs.kind} = 'heartbeat'`,
      set: { enabled: values.enabled, everyMinutes: values.everyMinutes, nextRunAt: values.nextRunAt, updatedAt: now },
    });
}
