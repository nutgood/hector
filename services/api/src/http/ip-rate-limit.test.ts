import { describe, expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { testApp, testDeps } from '../test-helpers';
import { IpRateLimiter } from './ip-rate-limit';

describe('IpRateLimiter', () => {
  test('burst up to capacity is allowed, then denied with retryAfterSec', () => {
    const clock = new FakeClock();
    const limiter = new IpRateLimiter({ perMinute: 5, clock });
    for (let i = 0; i < 5; i++) {
      expect(limiter.take('ip').allowed).toBe(true);
    }
    const denied = limiter.take('ip');
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSec).toBe(12);
  });

  test('refills over time', () => {
    const clock = new FakeClock();
    const limiter = new IpRateLimiter({ perMinute: 60, clock });
    for (let i = 0; i < 60; i++) {
      expect(limiter.take('ip').allowed).toBe(true);
    }
    expect(limiter.take('ip').allowed).toBe(false);
    clock.advance(5_000);
    for (let i = 0; i < 5; i++) {
      expect(limiter.take('ip').allowed).toBe(true);
    }
    expect(limiter.take('ip').allowed).toBe(false);
  });

  test('a denied take does not consume', () => {
    const clock = new FakeClock();
    const limiter = new IpRateLimiter({ perMinute: 2, clock });
    expect(limiter.take('ip').allowed).toBe(true);
    expect(limiter.take('ip').allowed).toBe(true);
    expect(limiter.take('ip').allowed).toBe(false);
    clock.advance(30_000);
    expect(limiter.take('ip').allowed).toBe(true);
  });

  test('keys are isolated', () => {
    const clock = new FakeClock();
    const limiter = new IpRateLimiter({ perMinute: 1, clock });
    expect(limiter.take('a').allowed).toBe(true);
    expect(limiter.take('b').allowed).toBe(true);
    expect(limiter.take('a').allowed).toBe(false);
  });

  test('full entries are dropped first at maxKeys', () => {
    const clock = new FakeClock();
    const limiter = new IpRateLimiter({ perMinute: 2, clock, maxKeys: 3 });
    expect(limiter.take('k2').allowed).toBe(true);
    expect(limiter.take('k2').allowed).toBe(true);
    expect(limiter.take('k3').allowed).toBe(true);
    expect(limiter.take('k3').allowed).toBe(true);
    clock.advance(60_000);
    expect(limiter.take('k1').allowed).toBe(true);
    expect(limiter.take('k1').allowed).toBe(true);
    expect(limiter.size()).toBe(3);
    expect(limiter.take('k4').allowed).toBe(true);
    expect(limiter.size()).toBe(2);
  });

  test('oldest-updated tenth is dropped when nothing is full', () => {
    const clock = new FakeClock();
    const limiter = new IpRateLimiter({ perMinute: 1, clock, maxKeys: 10 });
    for (let i = 0; i < 10; i++) {
      expect(limiter.take(`k${i}`).allowed).toBe(true);
      clock.advance(10);
    }
    expect(limiter.take('extra').allowed).toBe(true);
    expect(limiter.size()).toBe(10);
    expect(limiter.take('k0').allowed).toBe(true);
    expect(limiter.take('k9').allowed).toBe(false);
  });

  test('at least one entry is dropped at maxKeys of 1', () => {
    const clock = new FakeClock();
    const limiter = new IpRateLimiter({ perMinute: 1, clock, maxKeys: 1 });
    expect(limiter.take('a').allowed).toBe(true);
    expect(limiter.take('b').allowed).toBe(true);
    expect(limiter.size()).toBe(1);
    expect(limiter.take('a').allowed).toBe(true);
  });

  test('defaults to maxKeys of 50000', () => {
    const clock = new FakeClock();
    const limiter = new IpRateLimiter({ perMinute: 1_000_000, clock });
    for (let i = 0; i < 50_001; i++) {
      limiter.take(`ip-${i}`);
    }
    expect(limiter.size()).toBe(45_001);
  });
});

describe('ipRateLimit middleware', () => {
  test('denies with 429, Retry-After and error body', async () => {
    const ctx = testDeps();
    const limiter = new IpRateLimiter({ perMinute: 1, clock: ctx.clock });
    const app = testApp(ctx, { limiter });
    const first = await app.request('/nope', { headers: { 'X-Request-Id': 'rate-limit-test-1' } });
    expect(first.status).toBe(404);
    const second = await app.request('/nope');
    expect(second.status).toBe(429);
    expect(second.headers.get('Retry-After')).toBe('60');
    expect(second.headers.get('X-Request-Id')).not.toBeNull();
    const body = (await second.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('rate_limited');
    expect(body.error.message).toBe('Too many requests');
    ctx.clock.advance(60_000);
    const third = await app.request('/nope');
    expect(third.status).toBe(404);
  });

  test('ipv6 clients in the same /64 share a bucket, other /64s are independent', async () => {
    const ctx = testDeps();
    const limiter = new IpRateLimiter({ perMinute: 1, clock: ctx.clock });
    const first = testApp(ctx, { peer: '2001:db8:abcd:12::1', limiter });
    const samePrefix = testApp(ctx, { peer: '2001:db8:abcd:12:dead:beef:cafe:1', limiter });
    const otherPrefix = testApp(ctx, { peer: '2001:db8:abcd:13::1', limiter });
    expect((await first.request('/nope')).status).toBe(404);
    expect((await samePrefix.request('/nope')).status).toBe(429);
    expect((await otherPrefix.request('/nope')).status).toBe(404);
  });

  test('healthz and readyz are never limited', async () => {
    const ctx = testDeps();
    const limiter = new IpRateLimiter({ perMinute: 1, clock: ctx.clock });
    const app = testApp(ctx, { limiter });
    for (let i = 0; i < 10; i++) {
      expect((await app.request('/healthz')).status).toBe(200);
      expect((await app.request('/readyz')).status).toBe(200);
    }
    expect(limiter.size()).toBe(0);
  });
});
