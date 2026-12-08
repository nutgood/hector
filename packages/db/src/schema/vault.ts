import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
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
  },
  (t) => [
    unique('secrets_owner_name_unique').on(t.ownerId, t.name),
    check('secrets_kind_check', sql`${t.kind} in ('password', 'api_key', 'fields', 'oauth')`),
    check('secrets_name_check', sql`${t.name} ~ '^[a-z0-9][a-z0-9_-]{0,63}$'`),
    check('secrets_revoked_value_check', sql`${t.revokedAt} is null or ${t.valueEnc} is null`),
  ],
);
