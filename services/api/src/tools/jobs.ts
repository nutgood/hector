import type { ToolResult } from '@hector/agent-core';
import { HttpError } from '@hector/core';
import { inboxItems, withUser } from '@hector/db';
import { CronJobCreate, type Job, type JobCreate, WatchJobCreate } from '@hector/protocol';
import { z } from 'zod';
import { deliverNewItem } from '../inbox/dispatch';
import { createJob, deleteJob, describeJobSchedule, listJobs, postJobConfirmation } from '../inbox/jobs';
import { type BackgroundTurn, type ToolContext, type ToolDefinition, toolError } from './registry';

const MAX_POSTS_PER_TURN = 3;
const FOREGROUND_ONLY_TOOLS = new Set(['schedule_create', 'watch_create', 'job_delete']);

const scheduleInput = CronJobCreate.pick({ title: true, prompt: true, schedule: true, timezone: true });
const watchInput = WatchJobCreate.pick({ title: true, url: true, condition: true, everyMinutes: true });
const jobId = z.object({ id: z.uuid() });
const inboxPostInput = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().max(16000),
  priority: z.enum(['timely', 'normal']).default('normal'),
});

function jobSummary(job: Job) {
  return { id: job.id, kind: job.kind, title: job.title, schedule: describeJobSchedule(job), nextRunAt: job.nextRunAt };
}

async function createWithConfirmation(ctx: ToolContext, input: JobCreate): Promise<ToolResult> {
  try {
    const { job, itemId } = await withUser(ctx.deps.db.app, ctx.auth, async (tx) => {
      const created = await createJob(tx, ctx.auth.userId, input, ctx.deps.clock.now(), ctx.tainted);
      return { job: created, itemId: await postJobConfirmation(tx, ctx.auth.userId, created, ctx.threadId) };
    });
    await deliverNewItem(ctx.deps, ctx.auth, itemId);
    return { output: jobSummary(job), isError: false };
  } catch (error) {
    if (error instanceof HttpError && (error.status === 400 || error.status === 409)) return toolError(error.message);
    throw error;
  }
}

export const jobTools: ToolDefinition[] = [
  {
    spec: {
      name: 'schedule_create',
      description:
        'Schedule a prompt to run as a background task on a 5-field cron schedule; the timezone defaults to the user notification timezone',
      inputSchema: scheduleInput,
    },
    tier: 2,
    taints: false,
    execute: (ctx, input) =>
      createWithConfirmation(ctx, { kind: 'cron', ...scheduleInput.parse(input), silent: false, enabled: true }),
  },
  {
    spec: {
      name: 'watch_create',
      description: 'Watch a web page and notify the user when a condition about its content becomes true',
      inputSchema: watchInput,
    },
    tier: 2,
    taints: false,
    execute: (ctx, input) =>
      createWithConfirmation(ctx, { kind: 'watch', ...watchInput.parse(input), silent: false, enabled: true }),
  },
  {
    spec: { name: 'job_list', description: "List the user's scheduled jobs and watches", inputSchema: z.object({}) },
    tier: 1,
    taints: false,
    async execute({ deps, auth }) {
      const jobs = await withUser(deps.db.app, auth, listJobs);
      return { output: jobs.map(jobSummary), isError: false };
    },
  },
  {
    spec: { name: 'job_delete', description: 'Delete one of the user scheduled jobs or watches', inputSchema: jobId },
    tier: 2,
    taints: false,
    async execute({ deps, auth }, input) {
      const { id } = jobId.parse(input);
      await withUser(deps.db.app, auth, (tx) => deleteJob(tx, id));
      return { output: { deleted: id }, isError: false };
    },
  },
];

export function jobToolsFor(background: BackgroundTurn | null): ToolDefinition[] {
  return background === null ? jobTools : jobTools.filter((tool) => !FOREGROUND_ONLY_TOOLS.has(tool.spec.name));
}

export const backgroundTools: ToolDefinition[] = [
  {
    spec: {
      name: 'inbox_post',
      description: "Post an item to the user's inbox. Post nothing rather than noise.",
      inputSchema: inboxPostInput,
    },
    tier: 2,
    taints: false,
    async execute({ deps, auth, threadId, background }, input) {
      if (background === null) return toolError('inbox_post is only available in background runs');
      if (background.posted >= MAX_POSTS_PER_TURN) return toolError('Inbox post limit reached for this run');
      const item = inboxPostInput.parse(input);
      const rows = await withUser(deps.db.app, auth, (tx) =>
        tx
          .insert(inboxItems)
          .values({
            userId: auth.userId,
            kind: background.itemKind,
            title: item.title,
            body: item.body,
            priority: item.priority,
            jobId: background.jobId,
            threadId,
          })
          .returning({ id: inboxItems.id }),
      );
      background.posted += 1;
      for (const row of rows) await deliverNewItem(deps, auth, row.id);
      return { output: { posted: true }, isError: false };
    },
  },
];
