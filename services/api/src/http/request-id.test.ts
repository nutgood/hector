import { describe, expect, test } from 'bun:test';
import { testApp, testDeps, uuidPattern } from '../test-helpers';

function appWithFailingRoute() {
  const ctx = testDeps();
  const app = testApp(ctx);
  app.get('/boom', () => {
    throw new Error('boom');
  });
  return { ctx, app };
}

describe('requestId', () => {
  const cases: [string, Record<string, string>, (header: string | null) => boolean][] = [
    ['valid inbound id is echoed', { 'X-Request-Id': 'good-request-id-1' }, (v) => v === 'good-request-id-1'],
    ['spaces and punctuation replaced', { 'X-Request-Id': 'bad id!' }, (v) => uuidPattern.test(v ?? '')],
    ['too short replaced', { 'X-Request-Id': 'abcdefg' }, (v) => uuidPattern.test(v ?? '')],
    ['too long replaced', { 'X-Request-Id': 'a'.repeat(65) }, (v) => uuidPattern.test(v ?? '')],
    ['absent replaced', {}, (v) => uuidPattern.test(v ?? '')],
  ];

  for (const [name, headers, check] of cases) {
    test(name, async () => {
      const { app } = appWithFailingRoute();
      const res = await app.request('/healthz', { headers });
      expect(res.status).toBe(200);
      expect(check(res.headers.get('X-Request-Id'))).toBe(true);
    });
  }

  test('id present on 404 header and body', async () => {
    const { app } = appWithFailingRoute();
    const res = await app.request('/nope', { headers: { 'X-Request-Id': 'request-id-42' } });
    expect(res.status).toBe(404);
    expect(res.headers.get('X-Request-Id')).toBe('request-id-42');
    const body = await res.json();
    if (typeof body !== 'object' || body === null || !('error' in body)) {
      throw new Error('expected error body');
    }
    const error = (body as { error: { requestId: string } }).error;
    expect(error.requestId).toBe('request-id-42');
  });

  test('id present on 500 header and body', async () => {
    const { app } = appWithFailingRoute();
    const res = await app.request('/boom', { headers: { 'X-Request-Id': 'request-id-99' } });
    expect(res.status).toBe(500);
    expect(res.headers.get('X-Request-Id')).toBe('request-id-99');
    const body = (await res.json()) as { error: { requestId: string } };
    expect(body.error.requestId).toBe('request-id-99');
  });
});
