import { describe, expect, test } from 'bun:test';
import { z } from 'zod';
import { testApp, testDeps } from '../test-helpers';
import { readJson, readQuery } from './validate';

const schema = z.object({ name: z.string().optional(), n: z.number().optional() });

function validateApp() {
  const ctx = testDeps();
  const app = testApp(ctx);
  app.post('/parse', async (c) => c.json(await readJson(c, schema)));
  app.get('/query', (c) => c.json(readQuery(c, z.object({ page: z.coerce.number().int().optional() }))));
  return app;
}

const json = { 'Content-Type': 'application/json' };

describe('readJson', () => {
  const cases: Record<
    string,
    { body?: string; contentType?: string; status: number; code?: string; result?: unknown }
  > = {
    'wrong content type is 400 bad_request': {
      contentType: 'text/plain',
      body: '{"name":"a"}',
      status: 400,
      code: 'bad_request',
    },
    'missing content type is 400': { body: '{"name":"a"}', status: 400, code: 'bad_request' },
    'empty body parses as empty object': { contentType: json['Content-Type'], body: '', status: 200, result: {} },
    'charset suffix is accepted': {
      contentType: 'application/json; charset=utf-8',
      body: '{"name":"a"}',
      status: 200,
      result: { name: 'a' },
    },
    'malformed JSON is 400': {
      contentType: json['Content-Type'],
      body: '{oops',
      status: 400,
      code: 'bad_request',
    },
    'schema failure is 400 validation_failed': {
      contentType: json['Content-Type'],
      body: '{"n":"not-a-number"}',
      status: 400,
      code: 'validation_failed',
    },
    'valid body is 200': {
      contentType: json['Content-Type'],
      body: '{"name":"a","n":2}',
      status: 200,
      result: { name: 'a', n: 2 },
    },
  };

  for (const [name, tc] of Object.entries(cases)) {
    test(name, async () => {
      const app = validateApp();
      const headers: Record<string, string> = tc.contentType === undefined ? {} : { 'Content-Type': tc.contentType };
      const res = await app.request('/parse', { method: 'POST', headers, body: tc.body });
      expect(res.status).toBe(tc.status);
      const body = await res.json();
      if (tc.code !== undefined) {
        expect((body as { error: { code: string } }).error.code).toBe(tc.code);
      } else {
        expect(body).toEqual(tc.result);
      }
    });
  }
});

describe('readQuery', () => {
  test('parses the query string', async () => {
    const app = validateApp();
    const res = await app.request('/query?page=3');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ page: 3 });
  });

  test('empty query parses against all-optional schema', async () => {
    const app = validateApp();
    const res = await app.request('/query');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
  });

  test('invalid query is 400 validation_failed', async () => {
    const app = validateApp();
    const res = await app.request('/query?page=x');
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('validation_failed');
  });
});
