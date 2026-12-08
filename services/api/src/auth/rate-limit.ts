import type { Clock } from '@hector/core';
import { HttpError } from '@hector/core';
import { type Db, sql } from '@hector/db';

export interface RateRule {
  capacity: number;
  refillPerSec: number;
}

export const RATE_RULES = {
  runnerPair: { capacity: 10, refillPerSec: 10 / 3600 },
  authIp: { capacity: 30, refillPerSec: 30 / 600 },
  inviteIp: { capacity: 10, refillPerSec: 10 / 3600 },
  recoveryIp: { capacity: 5, refillPerSec: 5 / 3600 },
  recoveryUser: { capacity: 5, refillPerSec: 5 / 3600 },
  authFail: { capacity: 10, refillPerSec: 10 / 3600 },
  providerProbe: { capacity: 30, refillPerSec: 30 / 60 },
} as const satisfies Record<string, RateRule>;

export interface BucketDecision {
  allowed: boolean;
  retryAfterSec: number;
}

export interface PgRateLimiter {
  take(key: string, rule: RateRule, cost?: number): Promise<BucketDecision>;
  peek(key: string, rule: RateRule): Promise<BucketDecision>;
}

export function createPgRateLimiter(db: Db, clock: Clock): PgRateLimiter {
  return {
    async take(key, rule, cost = 1) {
      const now = clock.now().toISOString();
      const rows = await db.execute<{ tokens: number }>(sql`
        insert into rate_buckets (key, tokens, updated_at)
        values (${key}, ${rule.capacity}::double precision - ${cost}::double precision, ${now}::timestamptz)
        on conflict (key) do update set
          tokens = greatest(-${rule.capacity}::double precision,
            least(${rule.capacity}::double precision,
              rate_buckets.tokens +
                greatest(0, extract(epoch from (${now}::timestamptz - rate_buckets.updated_at))) *
                ${rule.refillPerSec}::double precision) -
              ${cost}::double precision),
          updated_at = ${now}::timestamptz
        returning tokens
      `);
      const tokens = firstToken(rows);
      const allowed = tokens >= 0;
      return { allowed, retryAfterSec: allowed ? 0 : Math.ceil(-tokens / rule.refillPerSec) };
    },
    async peek(key, rule) {
      const now = clock.now().toISOString();
      const rows = await db.execute<{ tokens: number }>(sql`
        select least(${rule.capacity}::double precision,
          tokens +
            greatest(0, extract(epoch from (${now}::timestamptz - updated_at))) *
            ${rule.refillPerSec}::double precision) as tokens
        from rate_buckets
        where key = ${key}
      `);
      const refilled = rows.length === 0 ? rule.capacity : firstToken(rows);
      const allowed = refilled >= 1;
      return { allowed, retryAfterSec: allowed ? 0 : Math.ceil((1 - refilled) / rule.refillPerSec) };
    },
  };
}

export function enforce(decision: BucketDecision): void {
  if (!decision.allowed) {
    throw new HttpError(429, 'rate_limited', 'Too many requests', {
      headers: { 'Retry-After': String(Math.max(1, decision.retryAfterSec)) },
    });
  }
}

function firstToken(rows: { tokens: number }[]): number {
  const row = rows[0];
  if (row === undefined || !Number.isFinite(row.tokens)) {
    throw new Error('rate_buckets query returned no numeric token count');
  }
  return row.tokens;
}
