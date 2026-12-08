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
  uuid,
} from 'drizzle-orm/pg-core';
import { threads } from './chat';
import { inboxItems } from './inbox';
import { runners } from './runner';
import { users } from './users';

export interface PursuitUsage {
  inputTokens: number;
  outputTokens: number;
}

export const pursuits = pgTable(
  'pursuits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    goal: text('goal').notNull(),
    why: text('why').notNull(),
    status: text('status').notNull().default('queued'),
    parentId: uuid('parent_id').references((): AnyPgColumn => pursuits.id, { onDelete: 'set null' }),
    depth: integer('depth').notNull().default(0),
    threadId: uuid('thread_id').references(() => threads.id, { onDelete: 'set null' }),
    runnerId: uuid('runner_id').references(() => runners.id, { onDelete: 'set null' }),
    model: text('model'),
    steps: integer('steps').notNull().default(0),
    usage: jsonb('usage').$type<PursuitUsage>().notNull().default(sql`'{"inputTokens":0,"outputTokens":0}'::jsonb`),
    deliverableItemId: uuid('deliverable_item_id').references(() => inboxItems.id, { onDelete: 'set null' }),
    createdTainted: boolean('created_tainted').notNull().default(false),
    stopRequestedAt: timestamp('stop_requested_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' }),
    deadlineAt: timestamp('deadline_at', { withTimezone: true, mode: 'date' }),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'date' }),
    error: text('error'),
  },
  (t) => [
    index('pursuits_user_list_idx').on(t.userId, t.createdAt.desc(), t.id.desc()),
    index('pursuits_queued_idx').on(t.createdAt).where(sql`${t.status} = 'queued'`),
    index('pursuits_parent_id_idx').on(t.parentId),
    check('pursuits_status_check', sql`${t.status} in ('queued', 'running', 'done', 'failed', 'stopped')`),
    check('pursuits_depth_check', sql`${t.depth} between 0 and 2`),
  ],
);
