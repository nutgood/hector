import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { getConnInfo } from 'hono/bun';
import { clientIp } from './http/client-ip';
import type { AppEnv } from './http/env';
import { errorHandler } from './http/errors';
import { IpRateLimiter, ipRateLimit } from './http/ip-rate-limit';
import { requestId } from './http/request-id';
import { startServer } from './server';
import { testApp, testDeps } from './test-helpers';

describe('startServer', () => {
  test('serves real HTTP traffic and shutdown stops the port', async () => {
    const ctx = testDeps({ env: { HECTOR_SHUTDOWN_DRAIN_MS: '0' } });
    const app = testApp(ctx);
    const running = startServer(ctx.deps, app, { port: 0 });
    expect(running.port).toBeGreaterThan(0);
    const url = `http://127.0.0.1:${running.port}`;
    const res = await fetch(`${url}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(ctx.deps.readiness.isDraining()).toBe(false);
    await running.shutdown();
    expect(ctx.deps.readiness.isDraining()).toBe(true);
    let refused = false;
    try {
      await fetch(`${url}/healthz`);
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
  });

  test('getConnInfo wiring keys the limiter by the peer address', async () => {
    const ctx = testDeps({ env: { HECTOR_SHUTDOWN_DRAIN_MS: '0' } });
    const app = new Hono<AppEnv>();
    app.use(requestId(ctx.deps.logger));
    app.use(clientIp(ctx.config, (c) => getConnInfo(c).remote.address ?? ''));
    app.use(ipRateLimit(new IpRateLimiter({ perMinute: 1, clock: ctx.clock })));
    app.get('/ip', (c) => c.json({ ip: c.var.clientIp }));
    app.onError(errorHandler);
    const running = startServer(ctx.deps, app, { port: 0 });
    const url = `http://127.0.0.1:${running.port}`;
    const first = await fetch(`${url}/ip`);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ip: '127.0.0.1' });
    const second = await fetch(`${url}/ip`);
    expect(second.status).toBe(429);
    await running.shutdown();
  });
});
