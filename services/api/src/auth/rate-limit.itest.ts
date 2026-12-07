import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FakeClock, HttpError } from '@hector/core';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { createPgRateLimiter, enforce, RATE_RULES } from './rate-limit';

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.close();
});

const baseTime = '2026-06-01T00:00:00.000Z';

function limiterAt(start: string = baseTime) {
  const clock = new FakeClock(start);
  return { clock, limiter: createPgRateLimiter(database.auth, clock) };
}

async function drain(limiter: ReturnType<typeof limiterAt>['limiter'], key: string): Promise<void> {
  for (let i = 0; i < RATE_RULES.authFail.capacity; i++) {
    const decision = await limiter.take(key, RATE_RULES.authFail);
    expect(decision.allowed).toBe(true);
  }
}

describe('take', () => {
  test('a fresh key allows capacity takes then denies', async () => {
    const { limiter } = limiterAt();
    for (let i = 0; i < RATE_RULES.authFail.capacity; i++) {
      const decision = await limiter.take('fresh-key', RATE_RULES.authFail);
      expect(decision.allowed).toBe(true);
      expect(decision.retryAfterSec).toBe(0);
    }
    const denied = await limiter.take('fresh-key', RATE_RULES.authFail);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSec).toBe(Math.ceil(1 / RATE_RULES.authFail.refillPerSec));
  });

  test('after advancing enough for one token, one more take is allowed', async () => {
    const { clock, limiter } = limiterAt();
    await drain(limiter, 'refill-key');
    expect((await limiter.peek('refill-key', RATE_RULES.authFail)).allowed).toBe(false);
    clock.advance(361_000);
    const refilled = await limiter.take('refill-key', RATE_RULES.authFail);
    expect(refilled.allowed).toBe(true);
    expect(refilled.retryAfterSec).toBe(0);
    expect((await limiter.take('refill-key', RATE_RULES.authFail)).allowed).toBe(false);
  });

  test('tokens never exceed capacity after a long idle', async () => {
    const { clock, limiter } = limiterAt();
    for (let i = 0; i < 5; i++) {
      expect((await limiter.take('idle-cap-key', RATE_RULES.authFail)).allowed).toBe(true);
    }
    clock.advance(10 * 24 * 60 * 60 * 1000);
    for (let i = 0; i < RATE_RULES.authFail.capacity; i++) {
      expect((await limiter.take('idle-cap-key', RATE_RULES.authFail)).allowed).toBe(true);
    }
    expect((await limiter.take('idle-cap-key', RATE_RULES.authFail)).allowed).toBe(false);
  });

  test('denied takes keep consuming, growing retry-after up to the floor', async () => {
    const { limiter } = limiterAt();
    await drain(limiter, 'hammer-key');
    const retries: number[] = [];
    for (let i = 0; i < 30; i++) {
      const decision = await limiter.take('hammer-key', RATE_RULES.authFail);
      expect(decision.allowed).toBe(false);
      retries.push(decision.retryAfterSec);
    }
    let previous = 0;
    for (const retry of retries) {
      expect(retry).toBeGreaterThanOrEqual(previous);
      previous = retry;
    }
    const maxRetry = Math.ceil(RATE_RULES.authFail.capacity / RATE_RULES.authFail.refillPerSec);
    for (let i = 0; i < RATE_RULES.authFail.capacity; i++) {
      expect(retries.at(i)).toBe(Math.ceil((i + 1) / RATE_RULES.authFail.refillPerSec));
    }
    expect(retries.at(9)).toBe(maxRetry);
    expect(retries.at(29)).toBe(maxRetry);
    for (const retry of retries) {
      expect(retry).toBeLessThanOrEqual(maxRetry);
    }
  });

  test('keys are isolated from each other', async () => {
    const { limiter } = limiterAt();
    await drain(limiter, 'isolated-a');
    expect((await limiter.take('isolated-a', RATE_RULES.authFail)).allowed).toBe(false);
    for (let i = 0; i < RATE_RULES.authFail.capacity; i++) {
      expect((await limiter.take('isolated-b', RATE_RULES.authFail)).allowed).toBe(true);
    }
  });

  test('20 concurrent takes on a capacity-10 bucket yield exactly 10 allowed', async () => {
    const { limiter } = limiterAt();
    const decisions = await Promise.all(
      Array.from({ length: 20 }, () => limiter.take('concurrent-key', RATE_RULES.authFail)),
    );
    expect(decisions.filter((decision) => decision.allowed).length).toBe(RATE_RULES.authFail.capacity);
  });

  test('a clock set earlier does not add tokens', async () => {
    const { clock, limiter } = limiterAt();
    for (let i = 0; i < 3; i++) {
      expect((await limiter.take('backwards-key', RATE_RULES.authFail)).allowed).toBe(true);
    }
    clock.set('2026-05-31T23:00:00.000Z');
    let allowed = 0;
    for (let i = 0; i < 20; i++) {
      const decision = await limiter.take('backwards-key', RATE_RULES.authFail);
      if (!decision.allowed) {
        break;
      }
      allowed += 1;
    }
    expect(allowed).toBe(RATE_RULES.authFail.capacity - 3);
  });
});

describe('peek', () => {
  test('does not consume and reports retry correctly when empty', async () => {
    const { limiter } = limiterAt();
    for (let i = 0; i < 5; i++) {
      const peeked = await limiter.peek('peek-key', RATE_RULES.inviteIp);
      expect(peeked.allowed).toBe(true);
      expect(peeked.retryAfterSec).toBe(0);
    }
    for (let i = 0; i < RATE_RULES.inviteIp.capacity; i++) {
      expect((await limiter.take('peek-key', RATE_RULES.inviteIp)).allowed).toBe(true);
    }
    const empty = await limiter.peek('peek-key', RATE_RULES.inviteIp);
    expect(empty.allowed).toBe(false);
    expect(empty.retryAfterSec).toBe(Math.ceil(1 / RATE_RULES.inviteIp.refillPerSec));
    expect((await limiter.take('peek-key', RATE_RULES.inviteIp)).allowed).toBe(false);
    const behind = await limiter.peek('peek-key', RATE_RULES.inviteIp);
    expect(behind.allowed).toBe(false);
    expect(behind.retryAfterSec).toBe(Math.ceil(2 / RATE_RULES.inviteIp.refillPerSec));
  });

  test('reports a full bucket for an unknown key', async () => {
    const { limiter } = limiterAt();
    const decision = await limiter.peek('unknown-key', RATE_RULES.authIp);
    expect(decision.allowed).toBe(true);
    expect(decision.retryAfterSec).toBe(0);
  });
});

function captureHttpError(fn: () => void): HttpError {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) {
      return err;
    }
    throw err;
  }
  throw new Error('expected enforce to throw an HttpError');
}

describe('enforce', () => {
  test('does nothing when allowed', () => {
    expect(() => enforce({ allowed: true, retryAfterSec: 0 })).not.toThrow();
  });

  test('throws a 429 HttpError with Retry-After of at least 1', () => {
    const error = captureHttpError(() => enforce({ allowed: false, retryAfterSec: 42 }));
    expect(error.status).toBe(429);
    expect(error.code).toBe('rate_limited');
    expect(error.headers['Retry-After']).toBe('42');
    const floored = captureHttpError(() => enforce({ allowed: false, retryAfterSec: 0 }));
    expect(floored.headers['Retry-After']).toBe('1');
    expect(Number(floored.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
  });

  test('429 comes out of a real denied bucket', async () => {
    const { limiter } = limiterAt();
    await drain(limiter, 'enforce-key');
    const decision = await limiter.take('enforce-key', RATE_RULES.authFail);
    const error = captureHttpError(() => enforce(decision));
    expect(error.status).toBe(429);
    expect(Number(error.headers['Retry-After'])).toBeGreaterThanOrEqual(1);
  });
});
