import { expect, test } from 'bun:test';
import { z } from 'zod';
import { defineRoutes, type RouteSpec } from './route-spec';

function spec(overrides: Partial<RouteSpec> = {}): RouteSpec {
  return {
    method: 'get',
    path: '/api/v1/things',
    operationId: 'listThings',
    summary: 'List things',
    tag: 'things',
    auth: 'session',
    responses: { 200: { description: 'ok' } },
    ...overrides,
  };
}

const params = z.object({ id: z.string() });

interface Case {
  specs: RouteSpec[];
  accepted: boolean;
  error?: string;
}

const cases: Record<string, Case> = {
  'accepts a minimal route': { specs: [spec()], accepted: true },
  'accepts a route with a path param and params schema': {
    specs: [spec({ path: '/api/v1/things/:id', operationId: 'getThing', request: { params } })],
    accepted: true,
  },
  'accepts several success codes': {
    specs: [spec({ responses: { 200: { description: 'ok' }, 201: { description: 'created' } } })],
    accepted: true,
  },
  'accepts the same path under different methods': {
    specs: [spec(), spec({ method: 'post', operationId: 'createThing' })],
    accepted: true,
  },
  'accepts the same method under different paths': {
    specs: [spec(), spec({ path: '/api/v1/others', operationId: 'listOthers' })],
    accepted: true,
  },
  'rejects a path without a leading slash': {
    specs: [spec({ path: 'api/v1/things' })],
    accepted: false,
    error: 'path must start with /',
  },
  'rejects a PascalCase operationId': {
    specs: [spec({ operationId: 'ListThings' })],
    accepted: false,
    error: 'operationId ListThings is not lowerCamelCase',
  },
  'rejects an operationId with an underscore': {
    specs: [spec({ operationId: 'list_things' })],
    accepted: false,
    error: 'operationId list_things is not lowerCamelCase',
  },
  'rejects an operationId starting with a digit': {
    specs: [spec({ operationId: '1Thing' })],
    accepted: false,
    error: 'operationId 1Thing is not lowerCamelCase',
  },
  'rejects an empty operationId': {
    specs: [spec({ operationId: '' })],
    accepted: false,
    error: 'operationId  is not lowerCamelCase',
  },
  'rejects a duplicate method and path': {
    specs: [spec(), spec()],
    accepted: false,
    error: 'duplicate method and path',
  },
  'rejects a duplicate operationId': {
    specs: [spec(), spec({ path: '/api/v1/others' })],
    accepted: false,
    error: 'duplicate operationId listThings',
  },
  'rejects a path param without a params schema': {
    specs: [spec({ path: '/api/v1/things/:id', operationId: 'getThing' })],
    accepted: false,
    error: 'path params require request.params',
  },
  'rejects a params schema missing a path param': {
    specs: [spec({ path: '/api/v1/things/:thingId', operationId: 'getThing', request: { params } })],
    accepted: false,
    error: 'path param thingId is missing from request.params',
  },
  'rejects a params schema whose keys are not all path params': {
    specs: [
      spec({
        path: '/api/v1/things',
        request: { params: z.object({ id: z.string() }) },
      }),
    ],
    accepted: false,
    error: 'request.params key id is not a path param',
  },
  'rejects a route without a success response': {
    specs: [spec({ responses: {} })],
    accepted: false,
    error: 'at least one success response is required',
  },
};

for (const [name, tc] of Object.entries(cases)) {
  test(name, () => {
    if (tc.accepted) {
      expect(defineRoutes(tc.specs)).toEqual(tc.specs);
    } else {
      expect(() => defineRoutes(tc.specs)).toThrow(tc.error);
    }
  });
}
