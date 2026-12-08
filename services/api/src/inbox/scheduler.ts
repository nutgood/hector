import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  jobs,
  lt,
  lte,
  pursuits,
  runners,
  sql,
  type Tx,
  users,
} from '@hector/db';
import { JobKind, Role } from '@hector/protocol';
import type { Deps } from '../deps';
import { type ClaimedPursuit, failPursuit, runPursuit, stopSandboxPod } from '../pursuits/run';
import { readPursuitInstanceSettings } from '../pursuits/settings';
import { deliverDigest, releaseHeldBlockers } from './dispatch';
import { runHeartbeatJob } from './heartbeat';
import { runCronJob } from './job-run';
import { heartbeatJobValues, nextRunFor } from './jobs';
import { notificationSettingsFrom } from './settings';
import { runWatchJob } from './watch-run';

const STALE_RUN_MS = 30 * 60 * 1000;
const DEFAULT_INTERVAL_MS = 15 * 1000;
const DEFAULT_CONCURRENCY = 3;
const MINUTE_MS = 60 * 1000;
const PURSUIT_CRASH_GRACE_MINUTES = 10;
export const PURSUIT_WORKSPACE_TTL_MS = 7 * 24 * 60 * MINUTE_MS;
const PURSUIT_CANDIDATES_PER_SLOT = 5;

export type ClaimedJob = typeof jobs.$inferSelect & { role: Role; claimedAt: Date };

export type JobRunner = (deps: Deps, job: ClaimedJob) => Promise<void>;
export type JobRunners = Partial<Record<JobKind, JobRunner>>;

export const defaultJobRunners: JobRunners = { cron: runCronJob, watch: runWatchJob, heartbeat: runHeartbeatJob };

export type PursuitRun = (deps: Deps, pursuit: ClaimedPursuit) => Promise<void>;

export interface SchedulerOptions {
  intervalMs?: number;
  concurrency?: number;
  runners?: JobRunners;
  runPursuit?: PursuitRun;
}

export interface Scheduler {
  tick(): Promise<void>;
}

export async function sweepStaleJobs(deps: Deps): Promise<number> {
  const cutoff = new Date(deps.clock.now().getTime() - STALE_RUN_MS);
  const rows = await deps.db.auth
    .update(jobs)
    .set({ runningSince: null })
    .where(lt(jobs.runningSince, cutoff))
    .returning({ id: jobs.id });
  return rows.length;
}

export async function ensureHeartbeatJobs(deps: Deps): Promise<number> {
  const missing = await deps.db.auth
    .select({ id: users.id, settings: users.settings })
    .from(users)
    .leftJoin(jobs, and(eq(jobs.userId, users.id), eq(jobs.kind, 'heartbeat')))
    .where(and(eq(users.status, 'active'), isNull(jobs.id)));
  if (missing.length === 0) return 0;
  const now = deps.clock.now();
  const created = await deps.db.auth
    .insert(jobs)
    .values(
      missing.map((user) => heartbeatJobValues(user.id, notificationSettingsFrom(user.settings).heartbeatHours, now)),
    )
    .onConflictDoNothing()
    .returning({ id: jobs.id });
  return created.length;
}

export async function claimDueJobs(deps: Deps, kinds: JobKind[], limit: number): Promise<ClaimedJob[]> {
  if (limit <= 0 || kinds.length === 0) return [];
  const now = deps.clock.now();
  return deps.db.auth.transaction(async (tx) => {
    const due = await tx
      .select({ job: jobs, role: users.role })
      .from(jobs)
      .innerJoin(users, eq(users.id, jobs.userId))
      .where(
        and(
          eq(jobs.enabled, true),
          lte(jobs.nextRunAt, now),
          isNull(jobs.runningSince),
          inArray(jobs.kind, kinds),
          eq(users.status, 'active'),
        ),
      )
      .orderBy(asc(jobs.nextRunAt))
      .limit(limit)
      .for('update', { of: jobs, skipLocked: true });
    const claimed: ClaimedJob[] = [];
    for (const { job, role } of due) {
      const nextRunAt = nextRunFor(job, now);
      await tx.update(jobs).set({ nextRunAt, runningSince: now }).where(eq(jobs.id, job.id));
      claimed.push({ ...job, nextRunAt, runningSince: now, role: Role.parse(role), claimedAt: now });
    }
    return claimed;
  });
}

async function claimOnePursuit(tx: Tx, candidate: { id: string; userId: string }, now: Date, deadlineAt: Date) {
  const locked = await tx.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_xact_lock(hashtextextended(${`pursuit-claim:${candidate.userId}`}, 0)) as locked`,
  );
  if (locked[0]?.locked !== true) return null;
  const running = await tx
    .select({ id: pursuits.id })
    .from(pursuits)
    .where(and(eq(pursuits.userId, candidate.userId), eq(pursuits.status, 'running')))
    .limit(1);
  if (running.length > 0) return null;
  const rows = await tx
    .update(pursuits)
    .set({ status: 'running', startedAt: now, deadlineAt })
    .where(and(eq(pursuits.id, candidate.id), eq(pursuits.status, 'queued')))
    .returning();
  return rows[0] ?? null;
}

export async function claimQueuedPursuits(deps: Deps, limit: number): Promise<ClaimedPursuit[]> {
  if (limit <= 0) return [];
  const now = deps.clock.now();
  return deps.db.auth.transaction(async (tx) => {
    const instance = await readPursuitInstanceSettings(tx);
    if (instance.pursuitsPaused) return [];
    const deadlineAt = new Date(now.getTime() + instance.maxMinutes * MINUTE_MS);
    const runningElsewhere = sql`exists (select 1 from ${pursuits} r where r.user_id = ${pursuits.userId} and r.status = 'running')`;
    const candidates = await tx
      .select({ id: pursuits.id, userId: pursuits.userId, role: users.role })
      .from(pursuits)
      .innerJoin(users, eq(users.id, pursuits.userId))
      .where(and(eq(pursuits.status, 'queued'), eq(users.status, 'active'), sql`not ${runningElsewhere}`))
      .orderBy(asc(pursuits.createdAt), asc(pursuits.id))
      .limit(limit * PURSUIT_CANDIDATES_PER_SLOT)
      .for('update', { of: pursuits, skipLocked: true });
    const claimed: ClaimedPursuit[] = [];
    const seenUsers = new Set<string>();
    for (const candidate of candidates) {
      if (claimed.length >= limit) break;
      if (seenUsers.has(candidate.userId)) continue;
      seenUsers.add(candidate.userId);
      const row = await claimOnePursuit(tx, candidate, now, deadlineAt);
      if (row !== null) claimed.push({ ...row, role: Role.parse(candidate.role) });
    }
    return claimed;
  });
}

export async function sweepCrashedPursuits(deps: Deps): Promise<number> {
  const cutoff = new Date(deps.clock.now().getTime() - PURSUIT_CRASH_GRACE_MINUTES * MINUTE_MS);
  const rows = await deps.db.auth
    .select({ pursuit: pursuits, role: users.role, runnerKind: runners.kind })
    .from(pursuits)
    .innerJoin(users, eq(users.id, pursuits.userId))
    .leftJoin(runners, eq(runners.id, pursuits.runnerId))
    .where(and(eq(pursuits.status, 'running'), lt(pursuits.deadlineAt, cutoff)));
  for (const row of rows) {
    const pursuit: ClaimedPursuit = { ...row.pursuit, role: Role.parse(row.role) };
    await failPursuit(deps, pursuit, null);
    if (row.runnerKind === 'sandbox' && pursuit.runnerId !== null) await stopSandboxPod(deps, pursuit.runnerId);
  }
  return rows.length;
}

export async function sweepPursuitWorkspaces(deps: Deps): Promise<number> {
  const sandbox = deps.sandbox;
  if (sandbox === undefined) return 0;
  const cutoff = new Date(deps.clock.now().getTime() - PURSUIT_WORKSPACE_TTL_MS);
  const rows = await deps.db.auth
    .select({ userId: pursuits.userId, threadId: runners.threadId })
    .from(pursuits)
    .innerJoin(runners, eq(runners.id, pursuits.runnerId))
    .where(
      and(
        eq(runners.kind, 'sandbox'),
        isNotNull(runners.threadId),
        eq(runners.threadId, pursuits.threadId),
        lt(pursuits.finishedAt, cutoff),
      ),
    );
  for (const row of rows) {
    if (row.threadId === null) continue;
    await sandbox.destroyForThread({ ownerId: row.userId, threadId: row.threadId });
  }
  return rows.length;
}

export async function runDeliveryPass(deps: Deps): Promise<void> {
  const rows = await deps.db.auth
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.status, 'active'));
  for (const row of rows) {
    const user = { userId: row.id, role: Role.parse(row.role) };
    try {
      await releaseHeldBlockers(deps, user);
      await deliverDigest(deps, user);
    } catch (err) {
      deps.logger.error({ err, userId: row.id }, 'delivery pass failed');
    }
  }
}

async function finishJob(deps: Deps, job: ClaimedJob): Promise<void> {
  await deps.db.auth
    .update(jobs)
    .set({ runningSince: null, lastRunAt: deps.clock.now() })
    .where(and(eq(jobs.id, job.id), eq(jobs.runningSince, job.claimedAt)));
}

async function runClaimed(deps: Deps, runners: JobRunners, job: ClaimedJob): Promise<void> {
  try {
    const kind = JobKind.safeParse(job.kind);
    const run = kind.success ? runners[kind.data] : undefined;
    if (run !== undefined) await run(deps, job);
  } catch (err) {
    deps.logger.error({ err, jobId: job.id, userId: job.userId }, 'job run failed');
  } finally {
    await finishJob(deps, job).catch((err: unknown) =>
      deps.logger.error({ err, jobId: job.id }, 'job finish write failed'),
    );
  }
}

async function runClaimedPursuit(deps: Deps, run: PursuitRun, pursuit: ClaimedPursuit): Promise<void> {
  try {
    await run(deps, pursuit);
  } catch (err) {
    deps.logger.error({ err, pursuitId: pursuit.id, userId: pursuit.userId }, 'pursuit run failed');
  }
}

export function createScheduler(deps: Deps, options: SchedulerOptions = {}): Scheduler {
  const runners = options.runners ?? defaultJobRunners;
  const pursue = options.runPursuit ?? runPursuit;
  const kinds = JobKind.options.filter((kind) => runners[kind] !== undefined);
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  let running = 0;
  const release = (): void => {
    running -= 1;
  };
  return {
    async tick() {
      await sweepStaleJobs(deps);
      await sweepCrashedPursuits(deps);
      await sweepPursuitWorkspaces(deps);
      if (runners.heartbeat !== undefined) await ensureHeartbeatJobs(deps);
      await runDeliveryPass(deps);
      const claimed = await claimDueJobs(deps, kinds, concurrency - running);
      running += claimed.length;
      const claimedPursuits = await claimQueuedPursuits(deps, concurrency - running);
      running += claimedPursuits.length;
      await Promise.all([
        ...claimed.map((job) => runClaimed(deps, runners, job).finally(release)),
        ...claimedPursuits.map((pursuit) => runClaimedPursuit(deps, pursue, pursuit).finally(release)),
      ]);
    },
  };
}

export function startScheduler(deps: Deps, options: SchedulerOptions = {}): { stop(): void } {
  const scheduler = createScheduler(deps, options);
  const tick = (): void => {
    void scheduler.tick().catch((err: unknown) => deps.logger.error({ err }, 'scheduler tick failed'));
  };
  tick();
  const timer = setInterval(tick, options.intervalMs ?? DEFAULT_INTERVAL_MS);
  return {
    stop() {
      clearInterval(timer);
    },
  };
}
