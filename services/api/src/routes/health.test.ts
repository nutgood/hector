import { describe, expect, test } from 'bun:test';
import { testApp, testDeps } from '../test-helpers';

describe('health routes', () => {
  test('healthz is always 200', async () => {
    const ctx = testDeps();
    const app = testApp(ctx);
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test('readyz is 200 while healthy', async () => {
    const ctx = testDeps();
    const app = testApp(ctx);
    const res = await app.request('/readyz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(ctx.pingState.calls).toBe(1);
  });

  test('readyz is 503 when ping fails', async () => {
    const ctx = testDeps();
    ctx.pingState.ok = false;
    const app = testApp(ctx);
    const res = await app.request('/readyz');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });

  test('readyz is 503 after beginDrain and stops calling ping', async () => {
    const ctx = testDeps();
    const app = testApp(ctx);
    expect((await app.request('/readyz')).status).toBe(200);
    ctx.deps.readiness.beginDrain();
    expect(ctx.deps.readiness.isDraining()).toBe(true);
    const before = ctx.pingState.calls;
    const res = await app.request('/readyz');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
    expect(ctx.pingState.calls).toBe(before);
  });
});
