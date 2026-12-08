import type { Clock, Config, Logger } from '@hector/core';
import type { Db } from '@hector/db';
import type { AuditWriter } from './audit';
import type { PgRateLimiter } from './auth/rate-limit';
import type { Readiness } from './http/readiness';
import type { BrokerClient } from './runners/broker-client';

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
}
