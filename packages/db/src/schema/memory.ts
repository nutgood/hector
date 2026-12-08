import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tsvector, vector } from './types';
import { users } from './users';

export const memoryFiles = pgTable(
  'memory_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    scope: text('scope').notNull(),
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    content: text('content').notNull(),
    version: integer('version').notNull().default(1),
    updatedBy: uuid('updated_by'),
    updatedVia: text('updated_via').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    unique('memory_files_scope_owner_path_key').on(t.scope, t.ownerId, t.path).nullsNotDistinct(),
    index('memory_files_scope_idx').on(t.scope, t.ownerId),
    check('memory_files_scope_check', sql`${t.scope} in ('personal', 'household')`),
    check('memory_files_updated_via_check', sql`${t.updatedVia} in ('user', 'agent')`),
  ],
);

export const memoryVersions = pgTable(
  'memory_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => memoryFiles.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    content: text('content').notNull(),
    authorId: uuid('author_id').notNull(),
    via: text('via').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    unique('memory_versions_file_version_key').on(t.fileId, t.version),
    check('memory_versions_via_check', sql`${t.via} in ('user', 'agent')`),
  ],
);

export const memoryChunks = pgTable(
  'memory_chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => memoryFiles.id, { onDelete: 'cascade' }),
    ord: integer('ord').notNull(),
    text: text('text').notNull(),
    tsv: tsvector('tsv').generatedAlwaysAs(sql`to_tsvector('simple', text)`),
    embedding: vector('embedding'),
    embeddingModel: text('embedding_model'),
  },
  (t) => [index('memory_chunks_tsv_idx').using('gin', t.tsv), unique('memory_chunks_file_ord_key').on(t.fileId, t.ord)],
);
