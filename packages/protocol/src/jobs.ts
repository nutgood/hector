import { z } from 'zod';
import { Timestamp } from './common';
import { IanaTimezone } from './inbox';

const MIN_WATCH_MINUTES = 15;
const DEFAULT_WATCH_MINUTES = 60;

export const JobKind = z.enum(['cron', 'watch', 'heartbeat']);
export type JobKind = z.infer<typeof JobKind>;

const JobTitle = z.string().trim().min(1).max(120);
const JobPrompt = z.string().trim().min(1).max(8000);
const CronSchedule = z.string().trim().min(1).max(100);
const WatchUrl = z.url({ protocol: /^https?$/ }).max(2048);
const WatchCondition = z.string().trim().min(1).max(1000);
const EveryMinutes = z
  .number()
  .int()
  .min(MIN_WATCH_MINUTES)
  .max(7 * 24 * 60);

export const Job = z.object({
  id: z.uuid(),
  kind: JobKind,
  title: z.string(),
  prompt: z.string().nullable(),
  schedule: z.string().nullable(),
  timezone: z.string(),
  url: z.string().nullable(),
  condition: z.string().nullable(),
  everyMinutes: z.number().int().nullable(),
  silent: z.boolean(),
  enabled: z.boolean(),
  nextRunAt: Timestamp.nullable(),
  lastRunAt: Timestamp.nullable(),
  runningSince: Timestamp.nullable(),
  createdAt: Timestamp,
});
export type Job = z.infer<typeof Job>;

export const CronJobCreate = z.strictObject({
  kind: z.literal('cron'),
  title: JobTitle,
  prompt: JobPrompt,
  schedule: CronSchedule,
  timezone: IanaTimezone.optional(),
  silent: z.boolean().default(false),
  enabled: z.boolean().default(true),
});
export type CronJobCreate = z.infer<typeof CronJobCreate>;

export const WatchJobCreate = z.strictObject({
  kind: z.literal('watch'),
  title: JobTitle,
  url: WatchUrl,
  condition: WatchCondition,
  everyMinutes: EveryMinutes.default(DEFAULT_WATCH_MINUTES),
  silent: z.boolean().default(false),
  enabled: z.boolean().default(true),
});
export type WatchJobCreate = z.infer<typeof WatchJobCreate>;

export const JobCreate = z.discriminatedUnion('kind', [CronJobCreate, WatchJobCreate]);
export type JobCreate = z.infer<typeof JobCreate>;

export const JobPatch = z.strictObject({
  enabled: z.boolean().optional(),
  title: JobTitle.optional(),
  prompt: JobPrompt.optional(),
  schedule: CronSchedule.optional(),
  timezone: IanaTimezone.optional(),
  url: WatchUrl.optional(),
  condition: WatchCondition.optional(),
  everyMinutes: EveryMinutes.optional(),
  silent: z.boolean().optional(),
});
export type JobPatch = z.infer<typeof JobPatch>;

export const JobResponse = z.object({ job: Job });
export type JobResponse = z.infer<typeof JobResponse>;

export const JobList = z.object({ jobs: z.array(Job) });
export type JobList = z.infer<typeof JobList>;
