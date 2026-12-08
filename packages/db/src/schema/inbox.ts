import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { devices } from './auth';
import { threads } from './chat';
import { approvals } from './runner';
import { users } from './users';

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    prompt: text('prompt'),
    schedule: text('schedule'),
    timezone: text('timezone').notNull().default('UTC'),
    url: text('url'),
    condition: text('condition'),
    everyMinutes: integer('every_minutes'),
    lastHash: text('last_hash'),
    silent: boolean('silent').notNull().default(false),
    createdTainted: boolean('created_tainted').notNull().default(false),
    enabled: boolean('enabled').notNull().default(true),
    nextRunAt: timestamp('next_run_at', { withTimezone: true, mode: 'date' }),
    runningSince: timestamp('running_since', { withTimezone: true, mode: 'date' }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('jobs_user_id_idx').on(t.userId),
    index('jobs_due_idx').on(t.nextRunAt).where(sql`${t.enabled}`),
    uniqueIndex('jobs_one_heartbeat_per_user').on(t.userId).where(sql`${t.kind} = 'heartbeat'`),
    check('jobs_kind_check', sql`${t.kind} in ('cron', 'watch', 'heartbeat')`),
    check('jobs_every_minutes_check', sql`${t.everyMinutes} is null or ${t.everyMinutes} >= 15`),
  ],
);

export const inboxItems = pgTable(
  'inbox_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    threadId: uuid('thread_id').references(() => threads.id, { onDelete: 'set null' }),
    jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'set null' }),
    approvalId: uuid('approval_id').references(() => approvals.id, { onDelete: 'set null' }),
    priority: text('priority').notNull().default('normal'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'date' }),
    archivedAt: timestamp('archived_at', { withTimezone: true, mode: 'date' }),
    feedback: text('feedback'),
    pushedAt: timestamp('pushed_at', { withTimezone: true, mode: 'date' }),
    digestId: uuid('digest_id').references((): AnyPgColumn => inboxItems.id, { onDelete: 'set null' }),
    attachmentIds: uuid('attachment_ids').array(),
  },
  (t) => [
    index('inbox_items_user_list_idx')
      .on(t.userId, t.createdAt.desc(), t.id.desc())
      .where(sql`${t.archivedAt} is null`),
    index('inbox_items_approval_id_idx').on(t.approvalId),
    uniqueIndex('inbox_items_digest_slot_unique').on(t.userId, t.createdAt).where(sql`${t.kind} = 'digest'`),
    check(
      'inbox_items_kind_check',
      sql`${t.kind} in ('job', 'watch', 'heartbeat', 'approval', 'system', 'digest', 'pursuit')`,
    ),
    check('inbox_items_priority_check', sql`${t.priority} in ('blocker', 'timely', 'normal')`),
    check('inbox_items_feedback_check', sql`${t.feedback} is null or ${t.feedback} in ('up', 'down')`),
  ],
);

export const pushTargets = pgTable(
  'push_targets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    token: text('token'),
    subscription: jsonb('subscription').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    unique('push_targets_device_kind_unique').on(t.deviceId, t.kind),
    index('push_targets_user_id_idx').on(t.userId),
    check('push_targets_kind_check', sql`${t.kind} in ('expo', 'webpush')`),
  ],
);
