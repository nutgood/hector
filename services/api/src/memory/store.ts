import { HttpError } from '@hector/core';
import { and, asc, desc, eq, isNull, memoryChunks, memoryFiles, memoryVersions, sql, type Tx } from '@hector/db';
import { MemoryPath, type MemoryScope, type MemoryVia } from '@hector/protocol';
import { chunkMarkdown } from './chunk';
import { reciprocalRankFusion } from './fusion';

const MAX_CONTENT_BYTES = 65_536;

export type MemoryFileRow = typeof memoryFiles.$inferSelect;

export interface FileLocator {
  scope: MemoryScope;
  path: string;
  userId: string;
}

export interface PutMemoryFileInput {
  scope: MemoryScope;
  path: string;
  content: string;
  baseVersion: number;
  userId: string;
  via: MemoryVia;
  now: Date;
}

export interface MemorySearchItem {
  scope: MemoryScope;
  path: string;
  snippet: string;
}

const STANDARD_FILES: Record<MemoryScope, Readonly<Record<string, string>>> = {
  personal: {
    'about.md': '# About\nWrite what the assistant should always know about you.\n',
    'interests.md': '# Interests\nWrite what you are into and what you want to try next.\n',
    'preferences.md': '# Preferences\nWrite how the assistant should talk to you and work with you.\n',
    'people.md': '# People\nWrite who the people around you are and what they mean to you.\n',
  },
  household: {
    'about.md': '# Household\nWrite the facts of your home: routines, places and plans.\n',
  },
};

export function isStandardFile(scope: MemoryScope, path: string): boolean {
  return STANDARD_FILES[scope][path] !== undefined;
}

function locatorCondition(loc: FileLocator) {
  const owner = loc.scope === 'household' ? isNull(memoryFiles.ownerId) : eq(memoryFiles.ownerId, loc.userId);
  return and(eq(memoryFiles.scope, loc.scope), owner, eq(memoryFiles.path, loc.path));
}

function notFound(): never {
  throw new HttpError(404, 'not_found', 'Memory file not found');
}

function conflict(message: string): never {
  throw new HttpError(409, 'conflict', message);
}

function internal(): never {
  throw new HttpError(500, 'internal', 'Memory write returned no row');
}

function concurrentWrite(): never {
  conflict('Memory file changed concurrently; retry with the current version');
}

function isUniqueViolation(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    const record = current as { code?: unknown; cause?: unknown };
    if (record.code === '23505') {
      return true;
    }
    current = record.cause;
  }
  return false;
}

async function selectFile(tx: Tx, loc: FileLocator): Promise<MemoryFileRow | undefined> {
  const rows = await tx.select().from(memoryFiles).where(locatorCondition(loc)).limit(1);
  return rows[0];
}

async function replaceChunks(tx: Tx, fileId: string, content: string): Promise<void> {
  await tx.delete(memoryChunks).where(eq(memoryChunks.fileId, fileId));
  const chunks = chunkMarkdown(content);
  if (chunks.length > 0) {
    await tx.insert(memoryChunks).values(chunks.map((text, ord) => ({ fileId, ord, text })));
  }
}

interface NewFileInput {
  scope: MemoryScope;
  path: string;
  content: string;
  userId: string;
  via: MemoryVia;
  now: Date;
}

function newFileValues(input: NewFileInput) {
  return {
    scope: input.scope,
    ownerId: input.scope === 'household' ? null : input.userId,
    path: input.path,
    content: input.content,
    version: 1,
    updatedBy: input.userId,
    updatedVia: input.via,
    updatedAt: input.now,
  };
}

async function writeVersionOne(tx: Tx, fileId: string, input: NewFileInput): Promise<void> {
  await tx.insert(memoryVersions).values({
    fileId,
    version: 1,
    content: input.content,
    authorId: input.userId,
    via: input.via,
    createdAt: input.now,
  });
  await replaceChunks(tx, fileId, input.content);
}

async function insertFile(tx: Tx, input: NewFileInput): Promise<MemoryFileRow> {
  const inserted = await tx.insert(memoryFiles).values(newFileValues(input)).returning();
  const row = inserted[0];
  if (row === undefined) {
    internal();
  }
  await writeVersionOne(tx, row.id, input);
  return row;
}

async function insertStandardFile(tx: Tx, input: NewFileInput): Promise<MemoryFileRow> {
  const inserted = await tx
    .insert(memoryFiles)
    .values(newFileValues(input))
    .onConflictDoNothing({ target: [memoryFiles.scope, memoryFiles.ownerId, memoryFiles.path] })
    .returning();
  const row = inserted[0];
  if (row !== undefined) {
    await writeVersionOne(tx, row.id, input);
    return row;
  }
  // do nothing waits for a concurrent inserter to commit, so the reselect sees its row
  const existing = await selectFile(tx, input);
  if (existing === undefined) {
    internal();
  }
  return existing;
}

export async function listFiles(tx: Tx, scope?: MemoryScope): Promise<MemoryFileRow[]> {
  const where = scope === undefined ? undefined : eq(memoryFiles.scope, scope);
  return tx.select().from(memoryFiles).where(where).orderBy(asc(memoryFiles.path), asc(memoryFiles.scope));
}

export interface SkillHeadRow {
  scope: MemoryScope;
  path: string;
  updatedAt: Date;
  head: string;
}

export async function listSkillHeads(
  tx: Tx,
  scope: MemoryScope,
  userId: string,
  limit: number,
  headChars: number,
): Promise<SkillHeadRow[]> {
  const owner = scope === 'household' ? isNull(memoryFiles.ownerId) : eq(memoryFiles.ownerId, userId);
  return tx
    .select({
      scope: sql<MemoryScope>`${memoryFiles.scope}`,
      path: memoryFiles.path,
      updatedAt: memoryFiles.updatedAt,
      head: sql<string>`left(${memoryFiles.content}, ${headChars})`,
    })
    .from(memoryFiles)
    .where(and(eq(memoryFiles.scope, scope), owner, sql`${memoryFiles.path} like 'skills/%'`))
    .orderBy(desc(memoryFiles.updatedAt), asc(memoryFiles.path))
    .limit(limit);
}

export async function getFile(tx: Tx, loc: FileLocator, now: Date): Promise<MemoryFileRow> {
  const existing = await selectFile(tx, loc);
  if (existing !== undefined) {
    return existing;
  }
  const template = STANDARD_FILES[loc.scope][loc.path];
  if (template === undefined) {
    notFound();
  }
  return insertStandardFile(tx, { ...loc, content: template, via: 'user', now });
}

export async function putFile(tx: Tx, input: PutMemoryFileInput): Promise<MemoryFileRow> {
  if (!MemoryPath.safeParse(input.path).success) {
    throw new HttpError(400, 'validation_failed', 'Invalid memory file path');
  }
  if (new TextEncoder().encode(input.content).length > MAX_CONTENT_BYTES) {
    throw new HttpError(400, 'validation_failed', 'Memory file content is limited to 64 KiB');
  }
  const existing = await selectFile(tx, input);
  if (existing === undefined) {
    if (input.baseVersion !== 0) {
      conflict('Memory file does not exist; baseVersion must be 0');
    }
    try {
      return await insertFile(tx, input);
    } catch (err) {
      if (isUniqueViolation(err)) {
        concurrentWrite();
      }
      throw err;
    }
  }
  if (existing.version !== input.baseVersion) {
    conflict(`Version mismatch: current version is ${existing.version}`);
  }
  const nextVersion = existing.version + 1;
  const updated = await tx
    .update(memoryFiles)
    .set({
      content: input.content,
      version: nextVersion,
      updatedBy: input.userId,
      updatedVia: input.via,
      updatedAt: input.now,
    })
    .where(and(eq(memoryFiles.id, existing.id), eq(memoryFiles.version, input.baseVersion)))
    .returning();
  const row = updated[0];
  if (row === undefined) {
    concurrentWrite();
  }
  try {
    await tx.insert(memoryVersions).values({
      fileId: existing.id,
      version: nextVersion,
      content: input.content,
      authorId: input.userId,
      via: input.via,
      createdAt: input.now,
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      concurrentWrite();
    }
    throw err;
  }
  await replaceChunks(tx, existing.id, input.content);
  return row;
}

export async function deleteFile(tx: Tx, loc: FileLocator): Promise<void> {
  const existing = await selectFile(tx, loc);
  if (existing === undefined) {
    notFound();
  }
  if (isStandardFile(loc.scope, loc.path)) {
    conflict('Standard memory files cannot be deleted');
  }
  await tx.delete(memoryFiles).where(eq(memoryFiles.id, existing.id));
}

export interface MemoryVersionRow {
  version: number;
  via: string;
  authorName: string | null;
  createdAt: Date;
}

export async function listVersions(tx: Tx, loc: FileLocator): Promise<MemoryVersionRow[]> {
  const existing = await selectFile(tx, loc);
  if (existing === undefined) {
    notFound();
  }
  return tx
    .select({
      version: memoryVersions.version,
      via: memoryVersions.via,
      authorName: sql<string | null>`hector_display_name(${memoryVersions.authorId})`,
      createdAt: memoryVersions.createdAt,
    })
    .from(memoryVersions)
    .where(eq(memoryVersions.fileId, existing.id))
    .orderBy(desc(memoryVersions.version));
}

export async function getVersion(tx: Tx, loc: FileLocator, version: number): Promise<string> {
  const existing = await selectFile(tx, loc);
  if (existing === undefined) {
    notFound();
  }
  const rows = await tx
    .select({ content: memoryVersions.content })
    .from(memoryVersions)
    .where(and(eq(memoryVersions.fileId, existing.id), eq(memoryVersions.version, version)))
    .limit(1);
  const row = rows[0];
  if (row === undefined) {
    notFound();
  }
  return row.content;
}

export async function restoreVersion(
  tx: Tx,
  loc: FileLocator,
  version: number,
  userId: string,
  via: MemoryVia,
  now: Date,
): Promise<MemoryFileRow> {
  const existing = await selectFile(tx, loc);
  if (existing === undefined) {
    notFound();
  }
  const rows = await tx
    .select({ content: memoryVersions.content })
    .from(memoryVersions)
    .where(and(eq(memoryVersions.fileId, existing.id), eq(memoryVersions.version, version)))
    .limit(1);
  const versionRow = rows[0];
  if (versionRow === undefined) {
    notFound();
  }
  return putFile(tx, {
    scope: loc.scope,
    path: loc.path,
    content: versionRow.content,
    baseVersion: existing.version,
    userId,
    via,
    now,
  });
}

export async function searchMemory(
  tx: Tx,
  query: string,
  limit: number,
  embedding?: { model: string; vector: number[] },
): Promise<MemorySearchItem[]> {
  const tsQuery = sql`websearch_to_tsquery('simple', ${query})`;
  const rows = await tx
    .select({
      id: memoryChunks.id,
      scope: memoryFiles.scope,
      path: memoryFiles.path,
      snippet: sql<string>`ts_headline('simple', ${memoryChunks.text}, ${tsQuery}, 'MaxFragments=2,MinWords=10,MaxWords=25')`,
    })
    .from(memoryChunks)
    .innerJoin(memoryFiles, eq(memoryFiles.id, memoryChunks.fileId))
    .where(sql`${memoryChunks.tsv} @@ ${tsQuery}`)
    .orderBy(sql`ts_rank(${memoryChunks.tsv}, ${tsQuery}) desc`, asc(memoryFiles.path), asc(memoryChunks.ord))
    .limit(embedding === undefined ? limit : 20);
  const vectorRows =
    embedding === undefined
      ? []
      : await tx
          .select({
            id: memoryChunks.id,
            scope: memoryFiles.scope,
            path: memoryFiles.path,
            snippet: memoryChunks.text,
          })
          .from(memoryChunks)
          .innerJoin(memoryFiles, eq(memoryFiles.id, memoryChunks.fileId))
          .where(and(eq(memoryChunks.embeddingModel, embedding.model), sql`${memoryChunks.embedding} is not null`))
          .orderBy(
            sql`${memoryChunks.embedding} <=> ${`[${embedding.vector.join(',')}]`}::vector`,
            asc(memoryFiles.path),
            asc(memoryChunks.ord),
          )
          .limit(20);
  const result = embedding === undefined ? rows : reciprocalRankFusion([rows, vectorRows], (row) => row.id, limit);
  return result.map((row) => ({
    scope: row.scope === 'household' ? 'household' : 'personal',
    path: row.path,
    snippet: row.snippet.replaceAll('<b>', '').replaceAll('</b>', ''),
  }));
}

export async function writeAgentFile(
  tx: Tx,
  input: FileLocator & { content: string; mode: 'replace' | 'append'; now: Date },
): Promise<MemoryFileRow> {
  const existing = await selectFile(tx, input);
  return putFile(tx, {
    ...input,
    content: input.mode === 'append' ? (existing?.content ?? '') + input.content : input.content,
    baseVersion: existing?.version ?? 0,
    via: 'agent',
  });
}
