import { HttpError } from '@hector/core';
import { type Tx, withUser } from '@hector/db';
import {
  type MemoryFileEntry,
  MemoryFileList,
  MemoryFileParams,
  MemoryFileResponse,
  MemoryListQuery,
  MemorySearchQuery,
  MemorySearchResults,
  MemoryVersionContent,
  MemoryVersionList,
  MemoryVersionParams,
  PutMemoryFileRequest,
  RestoreMemoryRequest,
} from '@hector/protocol';
import { Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson, readQuery } from '../http/validate';
import { embeddingModel, embedMemoryFile, embedTexts } from '../memory/embed-sweep';
import {
  deleteFile,
  getFile,
  getVersion,
  listFiles,
  listVersions,
  type MemoryFileRow,
  type MemoryVersionRow,
  putFile,
  restoreVersion,
  searchMemory,
} from '../memory/store';
import { buildTar } from '../memory/tar';
import { defineRoutes } from '../openapi/route-spec';

export const memoryRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/memory/files',
    operationId: 'memoryFilesList',
    summary: 'List the memory files visible to the user, ordered by path',
    tag: 'memory',
    auth: 'session',
    request: { query: MemoryListQuery },
    responses: { 200: { description: 'Memory file entries', schema: MemoryFileList } },
    errors: [400, 401],
  },
  {
    method: 'get',
    path: '/api/v1/memory/files/:scope/:path{.+}/versions',
    operationId: 'memoryVersionsList',
    summary: 'List the version history of a memory file',
    tag: 'memory',
    auth: 'session',
    request: { params: MemoryFileParams },
    responses: { 200: { description: 'Versions, newest first', schema: MemoryVersionList } },
    errors: [400, 401, 404],
  },
  {
    method: 'get',
    path: '/api/v1/memory/files/:scope/:path{.+}/versions/:version',
    operationId: 'memoryVersionGet',
    summary: 'Read the content of one memory file version',
    tag: 'memory',
    auth: 'session',
    request: { params: MemoryVersionParams },
    responses: { 200: { description: 'The stored content of the version', schema: MemoryVersionContent } },
    errors: [400, 401, 404],
  },
  {
    method: 'post',
    path: '/api/v1/memory/files/:scope/:path{.+}/restore',
    operationId: 'memoryRestore',
    summary: 'Restore a memory file version as a new version',
    tag: 'memory',
    auth: 'session',
    request: { params: MemoryFileParams, body: RestoreMemoryRequest },
    responses: { 200: { description: 'The file after the restore', schema: MemoryFileResponse } },
    errors: [400, 401, 404, 409],
  },
  {
    method: 'get',
    path: '/api/v1/memory/files/:scope/:path{.+}',
    operationId: 'memoryFileGet',
    summary: 'Read a memory file, lazily creating standard files',
    tag: 'memory',
    auth: 'session',
    request: { params: MemoryFileParams },
    responses: { 200: { description: 'The memory file', schema: MemoryFileResponse } },
    errors: [400, 401, 404],
  },
  {
    method: 'put',
    path: '/api/v1/memory/files/:scope/:path{.+}',
    operationId: 'memoryFilePut',
    summary: 'Create or update a memory file with optimistic concurrency',
    tag: 'memory',
    auth: 'session',
    request: { params: MemoryFileParams, body: PutMemoryFileRequest },
    responses: { 200: { description: 'The stored file', schema: MemoryFileResponse } },
    errors: [400, 401, 409],
  },
  {
    method: 'delete',
    path: '/api/v1/memory/files/:scope/:path{.+}',
    operationId: 'memoryFileDelete',
    summary: 'Delete a memory file and its history',
    tag: 'memory',
    auth: 'session',
    request: { params: MemoryFileParams },
    responses: { 204: { description: 'File deleted' } },
    errors: [400, 401, 409],
  },
  {
    method: 'get',
    path: '/api/v1/memory/search',
    operationId: 'memorySearch',
    summary: 'Full-text search over the memory chunks visible to the user',
    tag: 'memory',
    auth: 'session',
    request: { query: MemorySearchQuery },
    responses: { 200: { description: 'Matching chunks, best rank first', schema: MemorySearchResults } },
    errors: [400, 401],
  },
  {
    method: 'get',
    path: '/api/v1/memory/export',
    operationId: 'memoryExport',
    summary: 'Export all visible memory files as a tar archive',
    tag: 'memory',
    auth: 'session',
    responses: {
      200: {
        description: 'A tar archive with a personal/ and a household/ directory',
        contentType: 'application/x-tar',
      },
    },
    errors: [401],
  },
]);

const FILE_ROUTE = '/api/v1/memory/files/:scope/:path{.+}';
const VERSIONS_ROUTE = `${FILE_ROUTE}/versions`;
const VERSION_ROUTE = `${VERSIONS_ROUTE}/:version`;
const RESTORE_ROUTE = `${FILE_ROUTE}/restore`;

const SEARCH_LIMIT = 8;

function mapFileEntry(row: {
  scope: string;
  path: string;
  version: number;
  updatedAt: Date;
  updatedVia: string;
}): MemoryFileEntry {
  return {
    scope: row.scope === 'household' ? 'household' : 'personal',
    path: row.path,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    updatedVia: row.updatedVia === 'agent' ? 'agent' : 'user',
  };
}

function mapFile(row: MemoryFileRow) {
  return { file: { ...mapFileEntry(row), content: row.content } };
}

function mapVersion(row: MemoryVersionRow) {
  return {
    version: row.version,
    via: row.via === 'agent' ? ('agent' as const) : ('user' as const),
    authorName: row.authorName ?? 'Removed user',
    createdAt: row.createdAt.toISOString(),
  };
}

export function memoryRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const auth = (c: { var: { auth?: AuthContext } }): AuthContext => {
    const context = c.var.auth;
    if (context === undefined) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    return context;
  };

  routes.use('/api/v1/memory/*', requireSession(deps));

  routes.get('/api/v1/memory/files', async (c) => {
    const actor = auth(c);
    const { scope } = readQuery(c, MemoryListQuery);
    const rows = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) =>
      listFiles(tx, scope),
    );
    return c.json(MemoryFileList.parse({ items: rows.map(mapFileEntry) }));
  });

  routes.get(VERSIONS_ROUTE, async (c) => {
    const actor = auth(c);
    const params = MemoryFileParams.parse(c.req.param());
    const rows = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) =>
      listVersions(tx, { scope: params.scope, path: params.path, userId: actor.userId }),
    );
    return c.json(MemoryVersionList.parse({ items: rows.map(mapVersion) }));
  });

  routes.get(VERSION_ROUTE, async (c) => {
    const actor = auth(c);
    const params = MemoryVersionParams.parse(c.req.param());
    const content = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) =>
      getVersion(tx, { scope: params.scope, path: params.path, userId: actor.userId }, Number(params.version)),
    );
    return c.json(MemoryVersionContent.parse({ content }));
  });

  routes.post(RESTORE_ROUTE, async (c) => {
    const actor = auth(c);
    const params = MemoryFileParams.parse(c.req.param());
    const body = await readJson(c, RestoreMemoryRequest);
    const row = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) =>
      restoreVersion(
        tx,
        { scope: params.scope, path: params.path, userId: actor.userId },
        body.version,
        actor.userId,
        'user',
        deps.clock.now(),
      ),
    );
    await embedMemoryFile(deps, row.id);
    return c.json(MemoryFileResponse.parse(mapFile(row)));
  });

  routes.get(FILE_ROUTE, async (c) => {
    const actor = auth(c);
    const params = MemoryFileParams.parse(c.req.param());
    const row = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) =>
      getFile(tx, { scope: params.scope, path: params.path, userId: actor.userId }, deps.clock.now()),
    );
    return c.json(MemoryFileResponse.parse(mapFile(row)));
  });

  routes.put(FILE_ROUTE, async (c) => {
    const actor = auth(c);
    const params = MemoryFileParams.parse(c.req.param());
    const body = await readJson(c, PutMemoryFileRequest);
    const row = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) =>
      putFile(tx, {
        scope: params.scope,
        path: params.path,
        content: body.content,
        baseVersion: body.baseVersion,
        userId: actor.userId,
        via: 'user',
        now: deps.clock.now(),
      }),
    );
    await embedMemoryFile(deps, row.id);
    return c.json(MemoryFileResponse.parse(mapFile(row)));
  });

  routes.delete(FILE_ROUTE, async (c) => {
    const actor = auth(c);
    const params = MemoryFileParams.parse(c.req.param());
    await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) =>
      deleteFile(tx, { scope: params.scope, path: params.path, userId: actor.userId }),
    );
    return c.body(null, 204);
  });

  routes.get('/api/v1/memory/search', async (c) => {
    const actor = auth(c);
    const { q } = readQuery(c, MemorySearchQuery);
    let queryEmbedding: { model: string; vector: number[] } | undefined;
    try {
      const model = await embeddingModel(deps);
      if (model !== null) {
        const vectors = await embedTexts(deps, model, [q]);
        const vector = vectors[0];
        if (vector !== undefined) queryEmbedding = { model, vector };
      }
    } catch (err) {
      deps.logger.warn({ err }, 'query embedding failed');
    }
    const items = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) =>
      searchMemory(tx, q, SEARCH_LIMIT, queryEmbedding),
    );
    return c.json(MemorySearchResults.parse({ items }));
  });

  routes.get('/api/v1/memory/export', async (c) => {
    const actor = auth(c);
    const rows = await withUser(deps.db.app, { userId: actor.userId, role: actor.role }, (tx: Tx) => listFiles(tx));
    const tar = buildTar(
      rows.map((row) => ({
        name: `${row.scope}/${row.path}`,
        content: row.content,
        mtimeSec: Math.floor(row.updatedAt.getTime() / 1000),
      })),
    );
    return new Response(tar, {
      status: 200,
      headers: {
        'content-type': 'application/x-tar',
        'content-disposition': 'attachment; filename="hector-memory.tar"',
      },
    });
  });

  return routes;
}
