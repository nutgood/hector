import { describe, expect, test } from 'bun:test';
import { HttpError } from '@hector/core';
import { z } from 'zod';
import { testApp, testDeps } from '../test-helpers';
import { readQuery } from './validate';

function errorsApp() {
  const ctx = testDeps();
  const app = testApp(ctx);
  app.get('/http-error', () => {
    throw new HttpError(409, 'conflict', 'Conflict happened', { details: { field: 'name' } });
  });
  app.get('/http-error-headers', () => {
    throw new HttpError(425, 'conflict', 'Too early', { headers: { 'X-Custom': 'yes' } });
  });
  app.get('/http-error-bare', () => {
    throw new HttpError(400, 'bad_request', 'Bad');
  });
  app.get('/zod-error', (c) => c.json(readQuery(c, z.object({ page: z.coerce.number().int().min(1) }))));
  app.get('/boom', () => {
    throw new Error('secret internal details');
  });
  return { ctx, app };
}

interface ErrorCase {
  path: string;
  status: number;
  code: string;
  message: string;
  details?: unknown;
  header?: [string, string];
}

describe('error mapping', () => {
  const cases: Record<string, ErrorCase> = {
    'HttpError with details': {
      path: '/http-error',
      status: 409,
      code: 'conflict',
      message: 'Conflict happened',
      details: { field: 'name' },
    },
    'HttpError without details omits the key': {
      path: '/http-error-bare',
      status: 400,
      code: 'bad_request',
      message: 'Bad',
    },
    'ZodError becomes 400 with details': {
      path: '/zod-error?page=abc',
      status: 400,
      code: 'validation_failed',
      message: 'Request validation failed',
      details: 'zod-issues',
    },
    'unknown error becomes generic 500': {
      path: '/boom',
      status: 500,
      code: 'internal',
      message: 'Internal server error',
    },
  };

  for (const [name, tc] of Object.entries(cases)) {
    test(name, async () => {
      const { app } = errorsApp();
      const res = await app.request(tc.path);
      expect(res.status).toBe(tc.status);
      const body = (await res.json()) as { error: Record<string, unknown> };
      expect(body.error.code).toBe(tc.code);
      expect(body.error.message).toBe(tc.message);
      expect(typeof body.error.requestId).toBe('string');
      if (tc.details === undefined) {
        expect('details' in body.error).toBe(false);
      } else if (tc.details === 'zod-issues') {
        const details = body.error.details as { path: string; message: string }[];
        expect(Array.isArray(details)).toBe(true);
        expect(details.length).toBe(1);
        expect(details[0]?.path).toBe('page');
        expect(typeof details[0]?.message).toBe('string');
      } else {
        expect(body.error.details).toEqual(tc.details);
      }
    });
  }

  test('HttpError headers are copied to the response', async () => {
    const { app } = errorsApp();
    const res = await app.request('/http-error-headers');
    expect(res.status).toBe(425);
    expect(res.headers.get('X-Custom')).toBe('yes');
  });

  test('unknown error is logged and its message is not leaked', async () => {
    const { ctx, app } = errorsApp();
    const res = await app.request('/boom');
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret internal details');
    expect(ctx.logs.some((line) => line.includes('unhandled error'))).toBe(true);
  });

  test('404 shape', async () => {
    const { app } = errorsApp();
    const res = await app.request('/missing');
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: Record<string, unknown> };
    expect(body.error).toEqual({
      code: 'not_found',
      message: 'Not found',
      requestId: body.error.requestId,
    });
    expect(typeof body.error.requestId).toBe('string');
  });
});
