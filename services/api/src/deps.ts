import type { Clock, Config, Logger } from '@hector/core';
import type { Db } from '@hector/db';
import type { AuditWriter } from './audit';
import type { PgRateLimiter } from './auth/rate-limit';
import type { Readiness } from './http/readiness';
import type { PushTransports } from './inbox/push';
import type { CatalogEntry } from './integrations/catalog';
import type { BrokerClient } from './runners/broker-client';
import type { IntegrationPods } from './runners/integration-pods';
import type { SandboxManager } from './runners/sandbox';
import type { HostResolver } from './web';
import type { WsHub } from './ws/hub';

export interface ApprovalTiming {
  pollMs: number;
  timeoutMs: number;
}

export interface WebOverrides {
  fetch?: typeof fetch;
  resolver?: HostResolver;
}

export interface Deps {
  config: Config;
  logger: Logger;
  clock: Clock;
  db: { app: Db; auth: Db };
  readiness: Readiness;
  audit: AuditWriter;
  rateLimiter: PgRateLimiter;
  secretKey: CryptoKey;
  broker: BrokerClient;
  wsHub: WsHub;
  approvalTiming?: ApprovalTiming;
  web?: WebOverrides;
  sandbox?: SandboxManager;
  integrationPods?: IntegrationPods;
  catalog?: CatalogEntry[];
  push?: PushTransports;
}
