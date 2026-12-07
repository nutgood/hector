import type { Clock, Config, Logger } from '@hector/core';
import type { Db } from '@hector/db';
import type { Readiness } from './http/readiness';

export interface Deps {
  config: Config;
  logger: Logger;
  clock: Clock;
  db: { app: Db; auth: Db };
  readiness: Readiness;
}
