import { sql } from 'drizzle-orm';
import { boolean, check, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { integrations } from './integrations';
import { bytea } from './types';
import { users } from './users';

export const runners = pgTable(
  'runners',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    platform: text('platform').notNull(),
    version: text('version').notNull().default(''),
    tokenHash: bytea('token_hash').notNull().unique(),
    capabilities: text('capabilities').array().notNull().default(sql`'{}'::text[]`),
    allowedDirs: text('allowed_dirs').array().notNull().default(sql`'{}'::text[]`),
    mcpTools: jsonb('mcp_tools').$type<unknown>().notNull().default(sql`'[]'::jsonb`),
    sharedWithHousehold: boolean('shared_with_household').notNull().default(false),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
    pooledAt: timestamp('pooled_at', { withTimezone: true, mode: 'date' }),
    threadId: uuid('thread_id'),
    integrationId: uuid('integration_id').references(() => integrations.id, { onDelete: 'cascade' }),
    workspaceClaim: text('workspace_claim'),
  },
  (t) => [
    check('runners_kind_check', sql`${t.kind} in ('personal', 'sandbox')`),
    check('runners_pool_or_owner_check', sql`${t.ownerId} is not null or ${t.pooledAt} is not null`),
    uniqueIndex('runners_owner_integration_unique').on(t.ownerId, t.integrationId),
  ],
);

export const runnerPairings = pgTable('runner_pairings', {
  id: uuid('id').primaryKey().defaultRandom(),
  userCodeHash: bytea('user_code_hash').notNull().unique(),
  pollSecretHash: bytea('poll_secret_hash').notNull(),
  name: text('name').notNull(),
  platform: text('platform').notNull(),
  capabilities: text('capabilities').array().notNull(),
  approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
  runnerId: uuid('runner_id').references(() => runners.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
});

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    threadId: uuid('thread_id').notNull(),
    messageId: uuid('message_id').notNull(),
    kind: text('kind').notNull().default('tool'),
    reason: text('reason'),
    tool: text('tool').notNull(),
    input: jsonb('input').$type<unknown>().notNull(),
    payload: jsonb('payload').$type<unknown>(),
    runnerId: uuid('runner_id').references(() => runners.id, { onDelete: 'set null' }),
    tier: integer('tier').notNull(),
    tainted: boolean('tainted').notNull(),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [
    check('approvals_status_check', sql`${t.status} in ('pending', 'approved', 'denied', 'expired')`),
    check('approvals_kind_check', sql`${t.kind} in ('tool', 'takeover', 'secret', 'install')`),
  ],
);
