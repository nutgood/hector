import { type Clock, HttpError } from '@hector/core';
import type { MiddlewareHandler } from 'hono';
import { rateLimitKey } from './client-ip';
import type { AppEnv } from './env';

export interface RateDecision {
  allowed: boolean;
  retryAfterSec: number;
}

interface Bucket {
  tokens: number;
  updatedMs: number;
}

const defaultMaxKeys = 50_000;
const evictShare = 0.1;

export class IpRateLimiter {
  readonly #capacity: number;
  readonly #refillPerSec: number;
  readonly #maxKeys: number;
  readonly #clock: Clock;
  readonly #buckets = new Map<string, Bucket>();

  constructor(opts: { perMinute: number; clock: Clock; maxKeys?: number }) {
    this.#capacity = opts.perMinute;
    this.#refillPerSec = opts.perMinute / 60;
    this.#maxKeys = opts.maxKeys ?? defaultMaxKeys;
    this.#clock = opts.clock;
  }

  take(key: string): RateDecision {
    const now = this.#clock.now().getTime();
    const entry = this.#buckets.get(key);
    if (entry === undefined) {
      this.#evict(now);
      this.#buckets.set(key, { tokens: this.#capacity - 1, updatedMs: now });
      return { allowed: true, retryAfterSec: 0 };
    }
    const elapsedSec = Math.max(0, (now - entry.updatedMs) / 1000);
    const tokens = Math.min(this.#capacity, entry.tokens + elapsedSec * this.#refillPerSec);
    if (tokens < 1) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((1 - tokens) / this.#refillPerSec)),
      };
    }
    entry.tokens = tokens - 1;
    entry.updatedMs = now;
    return { allowed: true, retryAfterSec: 0 };
  }

  size(): number {
    return this.#buckets.size;
  }

  #evict(now: number): void {
    if (this.#buckets.size < this.#maxKeys) {
      return;
    }
    const full: string[] = [];
    for (const [key, entry] of this.#buckets) {
      const elapsedSec = Math.max(0, (now - entry.updatedMs) / 1000);
      if (entry.tokens + elapsedSec * this.#refillPerSec >= this.#capacity) {
        full.push(key);
      }
    }
    for (const key of full) {
      this.#buckets.delete(key);
    }
    if (this.#buckets.size < this.#maxKeys) {
      return;
    }
    const dropCount = Math.max(1, Math.ceil(this.#buckets.size * evictShare));
    const oldest = [...this.#buckets.entries()].sort(([, a], [, b]) => a.updatedMs - b.updatedMs);
    for (const [key] of oldest.slice(0, dropCount)) {
      this.#buckets.delete(key);
    }
  }
}

export function ipRateLimit(limiter: IpRateLimiter): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const path = c.req.path;
    if (path === '/healthz' || path === '/readyz') {
      await next();
      return;
    }
    const decision = limiter.take(rateLimitKey(c.var.clientIp));
    if (!decision.allowed) {
      throw new HttpError(429, 'rate_limited', 'Too many requests', {
        headers: { 'Retry-After': String(decision.retryAfterSec) },
      });
    }
    await next();
  };
}
