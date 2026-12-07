import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { buildOpenApi, toOpenApiPath } from './document';
import type { RouteSpec } from './route-spec';

const idParam = z.object({ id: z.string() });
const listQuery = z.object({
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(50),
  q: z.string(),
});
const createBody = z.strictObject({ name: z.string() });
const thing = z.object({ id: z.string(), name: z.string() });
const things = z.object({ items: z.array(thing) });

const specs: RouteSpec[] = [
  {
    method: 'post',
    path: '/api/v1/zeta',
    operationId: 'createZeta',
    summary: 'Create a zeta',
    tag: 'zeta',
    auth: 'admin',
    request: { body: createBody },
    responses: { 201: { description: 'Created', schema: thing } },
    errors: [403, 404],
  },
  {
    method: 'get',
    path: '/api/v1/zeta',
    operationId: 'listZeta',
    summary: 'List zetas',
    tag: 'zeta',
    auth: 'refresh',
    responses: { 200: { description: 'A list', schema: things } },
  },
  {
    method: 'delete',
    path: '/api/v1/zeta/:id',
    operationId: 'deleteZeta',
    summary: 'Delete a zeta',
    tag: 'zeta',
    auth: 'session',
    request: { params: idParam },
    responses: { 204: { description: 'Deleted' } },
    errors: [404],
  },
  {
    method: 'patch',
    path: '/api/v1/zeta/:id',
    operationId: 'renameZeta',
    summary: 'Rename a zeta',
    tag: 'zeta',
    auth: 'session',
    request: { params: idParam, body: createBody },
    responses: { 200: { description: 'Renamed', schema: thing } },
  },
  {
    method: 'get',
    path: '/api/v1/alpha',
    operationId: 'searchAlpha',
    summary: 'Search alphas',
    tag: 'alpha',
    auth: 'none',
    request: { query: listQuery },
    responses: { 200: { description: 'Results', schema: things } },
  },
];

const doc = buildOpenApi(specs, { title: 'Test API', version: '9.9.9' });

function at(...segments: string[]): unknown {
  let node: unknown = doc;
  for (const segment of segments) {
    if (typeof node !== 'object' || node === null) throw new Error(`missing ${segments.join('.')}`);
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

function countKeys(node: unknown, name: string): number {
  if (Array.isArray(node)) return node.reduce((total, item) => total + countKeys(item, name), 0);
  if (typeof node !== 'object' || node === null) return 0;
  const record = node as Record<string, unknown>;
  const childHits = Object.values(record).reduce<number>((total, value) => total + countKeys(value, name), 0);
  return (name in record ? 1 : 0) + childHits;
}

const pathCases: [string, string][] = [
  ['/healthz', '/healthz'],
  ['/api/v1/me/devices/:id', '/api/v1/me/devices/{id}'],
  ['/a/:x/b/:y', '/a/{x}/b/{y}'],
];

for (const [hono, openApi] of pathCases) {
  test(`toOpenApiPath ${hono}`, () => {
    expect(toOpenApiPath(hono)).toBe(openApi);
  });
}

test('the document has OpenAPI 3.1 metadata and shared components', () => {
  expect(doc.openapi).toBe('3.1.0');
  expect(doc.info).toEqual({ title: 'Test API', version: '9.9.9' });
  expect(at('components', 'securitySchemes')).toEqual({
    bearer: { type: 'http', scheme: 'bearer' },
    cookie: { type: 'apiKey', in: 'cookie', name: '__Host-hector_at' },
  });
  expect(Object.keys(at('components', 'schemas') as Record<string, unknown>)).toEqual(['ErrorBody']);
  expect(at('components', 'schemas', 'ErrorBody', 'properties', 'error', 'properties', 'code')).toEqual({
    type: 'string',
  });
});

test('paths are sorted and methods follow get, post, patch, delete', () => {
  expect(Object.keys(doc.paths as Record<string, unknown>)).toEqual([
    '/api/v1/alpha',
    '/api/v1/zeta',
    '/api/v1/zeta/{id}',
  ]);
  expect(Object.keys(at('paths', '/api/v1/zeta') as Record<string, unknown>)).toEqual(['get', 'post']);
  expect(Object.keys(at('paths', '/api/v1/zeta/{id}') as Record<string, unknown>)).toEqual(['patch', 'delete']);
});

test('operations carry operationId, summary, tag and security', () => {
  expect(at('paths', '/api/v1/alpha', 'get', 'operationId')).toBe('searchAlpha');
  expect(at('paths', '/api/v1/alpha', 'get', 'summary')).toBe('Search alphas');
  expect(at('paths', '/api/v1/alpha', 'get', 'tags')).toEqual(['alpha']);
  expect(at('paths', '/api/v1/alpha', 'get', 'security')).toEqual([]);
  expect(at('paths', '/api/v1/zeta', 'get', 'security')).toEqual([]);
  expect(at('paths', '/api/v1/zeta', 'post', 'security')).toEqual([{ bearer: [] }, { cookie: [] }]);
  expect(at('paths', '/api/v1/zeta/{id}', 'delete', 'security')).toEqual([{ bearer: [] }, { cookie: [] }]);
});

test('path parameters are required and query parameters follow input optionality', () => {
  expect(at('paths', '/api/v1/zeta/{id}', 'delete', 'parameters')).toEqual([
    { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
  ]);
  expect(at('paths', '/api/v1/alpha', 'get', 'parameters')).toMatchObject([
    { name: 'cursor', in: 'query', required: false },
    { name: 'limit', in: 'query', required: false },
    { name: 'q', in: 'query', required: true },
  ]);
});

test('a body schema becomes a required application/json request body', () => {
  expect(at('paths', '/api/v1/zeta', 'post', 'requestBody')).toEqual({
    required: true,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: { name: { type: 'string' } },
          required: ['name'],
          additionalProperties: false,
        },
      },
    },
  });
  expect(at('paths', '/api/v1/zeta', 'get', 'requestBody')).toBeUndefined();
});

test('success responses keep their schema, 204 has no content, errors reference ErrorBody', () => {
  expect(Object.keys(at('paths', '/api/v1/zeta', 'post', 'responses') as Record<string, unknown>)).toEqual([
    '201',
    '403',
    '404',
  ]);
  expect(at('paths', '/api/v1/zeta/{id}', 'delete', 'responses')).toEqual({
    '204': { description: 'Deleted' },
    '404': {
      description: '404 error',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
    },
  });
  expect(at('paths', '/api/v1/zeta', 'post', 'responses', '403')).toEqual({
    description: '403 error',
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
  });
});

test('no $schema key survives anywhere in the document', () => {
  expect(countKeys(doc, '$schema')).toBe(0);
});

test('the committed document parses and covers the registered routes', () => {
  const generated = JSON.parse(readFileSync(new URL('../../../../docs/api/openapi.json', import.meta.url), 'utf8')) as {
    openapi: string;
    paths: Record<string, unknown>;
  };
  expect(generated.openapi).toBe('3.1.0');
  expect(Object.keys(generated.paths).sort()).toEqual([
    '/api/v1/admin/audit',
    '/api/v1/admin/invites',
    '/api/v1/admin/invites/{id}',
    '/api/v1/admin/signout-all',
    '/api/v1/admin/users',
    '/api/v1/admin/users/{id}/disable',
    '/api/v1/admin/users/{id}/enable',
    '/api/v1/audit',
    '/api/v1/auth/invite/options',
    '/api/v1/auth/invite/verify',
    '/api/v1/auth/login/options',
    '/api/v1/auth/login/verify',
    '/api/v1/auth/logout',
    '/api/v1/auth/recovery/options',
    '/api/v1/auth/recovery/verify',
    '/api/v1/auth/refresh',
    '/api/v1/me',
    '/api/v1/me/devices',
    '/api/v1/me/devices/{id}',
    '/api/v1/me/passkeys',
    '/api/v1/me/passkeys/{id}',
    '/api/v1/ws',
    '/healthz',
    '/readyz',
  ]);
});
