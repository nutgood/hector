import { type Config, createLogger, FakeClock, importSecretKey, loadConfig } from '@hector/core';
import type { Db } from '@hector/db';
import type { Hono } from 'hono';
import { createApp } from './app';
import type { AuditEventInput, AuditWriter } from './audit';
import type { BucketDecision, PgRateLimiter } from './auth/rate-limit';
import type { Deps } from './deps';
import type { AppEnv } from './http/env';
import type { IpRateLimiter } from './http/ip-rate-limit';
import { createReadiness } from './http/readiness';
import { type BrokerClient, BrokerError } from './runners/broker-client';
import type { PoolTimerScheduler } from './runners/pool-loop';
import { createWsHub, type LiveWsHub } from './ws/hub';

export const testSecretKeyBase64 = 'QEb0qMe4/eyM+9uAoJICUwa23GwTft4N8y1dAmK/OjA=';

export interface TestOverrides {
  env?: Record<string, string>;
  clock?: FakeClock;
  db?: { app: Db; auth: Db };
  audit?: AuditWriter;
  rateLimiter?: PgRateLimiter;
  secretKey?: CryptoKey;
  broker?: BrokerClient;
  wsHub?: LiveWsHub;
  approvalTiming?: Deps['approvalTiming'];
  web?: Deps['web'];
  sandbox?: Deps['sandbox'];
  integrationPods?: Deps['integrationPods'];
  catalog?: Deps['catalog'];
  push?: Deps['push'];
}

export interface PingState {
  ok: boolean;
  calls: number;
}

export interface TestContext {
  deps: Deps;
  config: Config;
  clock: FakeClock;
  logs: string[];
  pingState: PingState;
  auditEvents: AuditEventInput[];
}

const allowAll: BucketDecision = { allowed: true, retryAfterSec: 0 };

const defaultSecretKey = await importSecretKey(testSecretKeyBase64);

export const testInternalToken = 'test-internal-token-0123456789abcdef';

const offlineBroker: BrokerClient = {
  async rpc() {
    throw new BrokerError('runner_unavailable', 'Runner is not connected');
  },
  async online() {
    return new Set();
  },
  async waitForOnline() {
    return false;
  },
};

export function testDeps(overrides: TestOverrides = {}): TestContext {
  const config = loadConfig({
    HECTOR_ENV: 'test',
    HECTOR_PUBLIC_URL: 'https://hector.test',
    HECTOR_INTERNAL_TOKEN: testInternalToken,
    HECTOR_BROKER_URL: 'http://127.0.0.1:8081',
    ...overrides.env,
  });
  const clock = overrides.clock ?? new FakeClock();
  const logs: string[] = [];
  const logger = createLogger(config, {
    write: (line) => {
      logs.push(line);
    },
  });
  const pingState: PingState = { ok: true, calls: 0 };
  const auditEvents: AuditEventInput[] = [];
  const stubAudit: AuditWriter = {
    async write(event) {
      auditEvents.push(event);
    },
  };
  const stubRateLimiter: PgRateLimiter = {
    async take() {
      return allowAll;
    },
    async peek() {
      return allowAll;
    },
  };
  const deps: Deps = {
    config,
    logger,
    clock,
    db: overrides.db ?? { app: {} as Db, auth: {} as Db },
    readiness: createReadiness(async () => {
      pingState.calls += 1;
      return pingState.ok;
    }),
    audit: overrides.audit ?? stubAudit,
    rateLimiter: overrides.rateLimiter ?? stubRateLimiter,
    secretKey: overrides.secretKey ?? defaultSecretKey,
    broker: overrides.broker ?? offlineBroker,
    wsHub: overrides.wsHub ?? createWsHub(),
    approvalTiming: overrides.approvalTiming,
    web: overrides.web,
    sandbox: overrides.sandbox,
    integrationPods: overrides.integrationPods,
    catalog: overrides.catalog,
    push: overrides.push,
  };
  return { deps, config, clock, logs, pingState, auditEvents };
}

export function testApp(ctx: TestContext, opts?: { peer?: string; limiter?: IpRateLimiter }): Hono<AppEnv> {
  return createApp(ctx.deps, {
    peerAddress: () => opts?.peer ?? '127.0.0.1',
    ipRateLimiter: opts?.limiter,
  });
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface PoolTimers {
  schedule: PoolTimerScheduler;
  advance(ms: number): void;
  pendingTimers(): number;
}

export function createPoolTimers(clock: FakeClock): PoolTimers {
  const due: { id: number; at: number; fn: () => void }[] = [];
  let nextId = 0;
  return {
    schedule(fn, delayMs) {
      const id = nextId;
      nextId += 1;
      due.push({ id, at: clock.now().getTime() + delayMs, fn });
      return () => {
        const index = due.findIndex((timer) => timer.id === id);
        if (index !== -1) due.splice(index, 1);
      };
    },
    advance(ms) {
      const target = clock.now().getTime() + ms;
      for (;;) {
        const next = due.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (next === undefined) break;
        due.splice(
          due.findIndex((timer) => timer.id === next.id),
          1,
        );
        clock.set(new Date(next.at));
        next.fn();
      }
      clock.set(new Date(target));
    },
    pendingTimers: () => due.length,
  };
}
