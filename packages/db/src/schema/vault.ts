import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { approvals } from './runner';
import { bytea } from './types';
import { users } from './users';

export const secrets = pgTable(
  'secrets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    valueEnc: bytea('value_enc'),
    allowedHosts: text('allowed_hosts').array().notNull().default(sql`'{}'::text[]`),
    integrations: text('integrations').array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true, mode: 'date' }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'date' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
    needsReconnect: boolean('needs_reconnect').notNull().default(false),
  },
  (t) => [
    unique('secrets_owner_name_unique').on(t.ownerId, t.name),
    check('secrets_kind_check', sql`${t.kind} in ('password', 'api_key', 'fields', 'oauth')`),
    check('secrets_name_check', sql`${t.name} ~ '^[a-z0-9][a-z0-9_-]{0,63}$'`),
    check('secrets_revoked_value_check', sql`${t.revokedAt} is null or ${t.valueEnc} is null`),
  ],
);

export const oauthStates = pgTable(
  'oauth_states',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    stateHash: bytea('state_hash').notNull().unique(),
    approvalId: uuid('approval_id')
      .notNull()
      .references(() => approvals.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeVerifierEnc: bytea('code_verifier_enc').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    startTokenHash: bytea('start_token_hash').unique(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (t) => [index('oauth_states_expires_at_idx').on(t.expiresAt)],
);

export const egressTokens = pgTable('egress_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  tokenHash: bytea('token_hash').notNull().unique(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  integration: text('integration').notNull(),
  // null only on tokens minted before revocation was keyed by integration id; those expire within a day
  integrationId: uuid('integration_id'),
  versionId: text('version_id'),
  allowedHosts: text('allowed_hosts').array().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
});
