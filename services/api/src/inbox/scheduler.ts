import { and, asc, eq, inArray, isNull, jobs, lt, lte, users } from '@hector/db';
import { JobKind, Role } from '@hector/protocol';
import type { Deps } from '../deps';
import { deliverDigest, releaseHeldBlockers } from './dispatch';
import { runHeartbeatJob } from './heartbeat';
import { runCronJob } from './job-run';
import { heartbeatJobValues, nextRunFor } from './jobs';
import { notificationSettingsFrom } from './settings';
import { runWatchJob } from './watch-run';

const STALE_RUN_MS = 30 * 60 * 1000;
const DEFAULT_INTERVAL_MS = 15 * 1000;
const DEFAULT_CONCURRENCY = 3;

export type ClaimedJob = typeof jobs.$inferSelect & { role: Role; claimedAt: Date };

export type JobRunner = (deps: Deps, job: ClaimedJob) => Promise<void>;
export type JobRunners = Partial<Record<JobKind, JobRunner>>;

export const defaultJobRunners: JobRunners = { cron: runCronJob, watch: runWatchJob, heartbeat: runHeartbeatJob };

export interface SchedulerOptions {
  intervalMs?: number;
  concurrency?: number;
  runners?: JobRunners;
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

export function createScheduler(deps: Deps, options: SchedulerOptions = {}): Scheduler {
  const runners = options.runners ?? defaultJobRunners;
  const kinds = JobKind.options.filter((kind) => runners[kind] !== undefined);
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  let running = 0;
  return {
    async tick() {
      await sweepStaleJobs(deps);
      if (runners.heartbeat !== undefined) await ensureHeartbeatJobs(deps);
      await runDeliveryPass(deps);
      const claimed = await claimDueJobs(deps, kinds, concurrency - running);
      running += claimed.length;
      await Promise.all(
        claimed.map((job) =>
          runClaimed(deps, runners, job).finally(() => {
            running -= 1;
          }),
        ),
      );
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
