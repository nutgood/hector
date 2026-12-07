import { describe, expect, test } from 'bun:test';
import { testApp, testDeps } from './test-helpers';

describe('body limit', () => {
  test('oversized body gives 413 payload_too_large before routing', async () => {
    const ctx = testDeps({ env: { HECTOR_BODY_LIMIT_BYTES: '1024' } });
    const app = testApp(ctx);
    const res = await app.request('/api/does-not-exist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'x'.repeat(2_048),
    });
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('payload_too_large');
    expect(res.headers.get('X-Request-Id')).not.toBeNull();
    expect(res.headers.get('Content-Security-Policy')).not.toBeNull();
  });

  test('body at the limit passes through to routing', async () => {
    const ctx = testDeps({ env: { HECTOR_BODY_LIMIT_BYTES: '1024' } });
    const app = testApp(ctx);
    const res = await app.request('/api/does-not-exist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'x'.repeat(512),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });
});
