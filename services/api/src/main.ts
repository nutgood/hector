import {
  type Config,
  ConfigError,
  createLogger,
  importSecretKey,
  loadConfig,
  requireFor,
  systemClock,
} from '@hector/core';
import { createDb, createNotifications, createPools, migrate, ping } from '@hector/db';
import { getConnInfo } from 'hono/bun';
import { createApp } from './app';
import { createAuditWriter } from './audit';
import { createPgRateLimiter } from './auth/rate-limit';
import { sweepInterruptedTurns } from './chat/sweep';
import { runAdminCommand } from './cli/admin';
import { runPushCommand } from './cli/push';
import type { Deps } from './deps';
import { createReadiness } from './http/readiness';
import { startScheduler } from './inbox/scheduler';
import { createPushTransports } from './inbox/transports';
import { defaultCatalogDir, loadCatalog } from './integrations/catalog';
import { createInClusterK8sClient } from './k8s/client';
import { sweepEmbeddings } from './memory/embed-sweep';
import { startProviderConfigSync } from './providers/config-sync';
import { refreshAutoModels } from './providers/refresh';
import { startBroker } from './runners/broker';
import { createBrokerClient } from './runners/broker-client';
import { createIntegrationPods } from './runners/integration-pods';
import { type PodPool, startPoolPodLoop } from './runners/pod-pool';
import { createSandboxReaper, REAP_INTERVAL_MS } from './runners/reaper';
import { createSandboxManager } from './runners/sandbox';
import { startPoolVolumeLoop, type VolumePool } from './runners/volume-pool';
import { createWsRuntime, startServer } from './server';
import { startEgress } from './vault/egress';
import { createWsFanout } from './ws/fanout';
import { createWsHub } from './ws/hub';

const usage = 'usage: hector-server [serve|broker|egress|migrate|admin|push]';
const TURN_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_MODELS_REFRESH_INTERVAL_MS = 60 * 60 * 1000;

function reportConfigError(err: ConfigError): void {
  for (const issue of err.issues) {
    process.stderr.write(`${issue}\n`);
  }
}

async function serve(config: Config): Promise<void> {
  requireFor(config, 'serve');
  const appUrl = config.databaseUrlApp;
  const authUrl = config.databaseUrlAuth;
  if (appUrl === undefined || authUrl === undefined) {
    throw new ConfigError(['HECTOR_DATABASE_URL_APP and HECTOR_DATABASE_URL_AUTH: required for serve']);
  }
  if (config.secretKey === undefined) {
    throw new ConfigError(['HECTOR_SECRET_KEY: required for serve']);
  }
  if (config.internalToken === undefined || config.brokerUrl === undefined) {
    throw new ConfigError(['HECTOR_INTERNAL_TOKEN and HECTOR_BROKER_URL: required for serve']);
  }
  const broker = createBrokerClient({ url: config.brokerUrl, token: config.internalToken });
  const secretKey = await importSecretKey(config.secretKey);
  const logger = createLogger(config);
  const pools = createPools({ appUrl, authUrl, max: config.dbPoolMax });
  const hub = createWsHub();
  const notifications = createNotifications(appUrl);
  const wsHub = createWsFanout({ hub, notifications, logger });
  await wsHub.start();
  let volumePool: VolumePool | undefined;
  let podPool: PodPool | undefined;
  const deps: Deps = {
    config,
    logger,
    clock: systemClock,
    db: { app: pools.app, auth: pools.auth },
    readiness: createReadiness(() => ping(pools.app, 1000)),
    audit: createAuditWriter(pools.auth, systemClock, logger),
    rateLimiter: createPgRateLimiter(pools.auth, systemClock),
    secretKey,
    broker,
    wsHub,
    push: createPushTransports(config.push),
    catalog: await loadCatalog(config.integrationsDir ?? defaultCatalogDir(), logger),
  };
  if (config.sandbox.enabled && config.sandbox.image !== undefined) {
    const k8s = createInClusterK8sClient();
    const cluster = {
      db: pools.auth,
      k8s,
      broker,
      clock: systemClock,
      logger,
      namespace: config.sandbox.namespace,
      runtimeClassName: config.sandbox.runtimeClassName,
    };
    const { browserTestOrigins } = config.sandbox;
    if (browserTestOrigins.length > 0) {
      logger.warn({ origins: browserTestOrigins }, 'sandbox browser test origins are set');
    }
    if (config.sandbox.poolVolumes > 0) {
      volumePool = startPoolVolumeLoop({
        ...cluster,
        image: config.sandbox.image,
        storageClass: config.sandbox.storageClass,
        target: config.sandbox.poolVolumes,
      });
    }
    if (config.sandbox.poolPods > 0) {
      podPool = startPoolPodLoop({
        ...cluster,
        image: config.sandbox.image,
        storageClass: config.sandbox.storageClass,
        serverUrl: config.brokerUrl,
        browserTestOrigins,
        broker,
        target: config.sandbox.poolPods,
      });
    }
    deps.sandbox = createSandboxManager({
      ...cluster,
      image: config.sandbox.image,
      storageClass: config.sandbox.storageClass,
      serverUrl: config.brokerUrl,
      browserTestOrigins,
      poolVolumes: config.sandbox.poolVolumes > 0,
      poolPods: config.sandbox.poolPods > 0,
      onVolumeClaimed: () => volumePool?.notify(),
      onPoolClaimed: () => podPool?.notify(),
    });
    if (config.egressUrl !== undefined) {
      deps.integrationPods = createIntegrationPods({
        ...cluster,
        image: config.sandbox.image,
        serverUrl: config.brokerUrl,
        egressUrl: config.egressUrl,
      });
    }
  }
  const ws = createWsRuntime({ hub });
  const providersConfig = await startProviderConfigSync(deps);
  const app = createApp(deps, {
    peerAddress: (c) => getConnInfo(c).remote.address ?? '',
    ws: ws.options,
  });
  const running = startServer(deps, app, { ws });
  logger.info({ port: running.port }, 'listening');
  const sweepTurns = (): void => {
    void sweepInterruptedTurns(deps).catch((err: unknown) => {
      logger.error({ err }, 'interrupted turn sweep failed');
    });
  };
  sweepTurns();
  const sweepTimer = setInterval(sweepTurns, TURN_SWEEP_INTERVAL_MS);
  const sweepMemory = (): void => {
    void sweepEmbeddings(deps).catch((err: unknown) => logger.warn({ err }, 'embedding sweep failed'));
  };
  sweepMemory();
  const embeddingTimer = setInterval(sweepMemory, 10 * 60 * 1000);
  const refreshModels = (): void => {
    void refreshAutoModels(deps).catch((err: unknown) => logger.warn({ err }, 'provider auto model refresh failed'));
  };
  refreshModels();
  const refreshTimer = setInterval(refreshModels, AUTO_MODELS_REFRESH_INTERVAL_MS);
  const scheduler = startScheduler(deps);
  let closing = false;
  const shutdown = (): void => {
    if (closing) {
      return;
    }
    closing = true;
    clearInterval(sweepTimer);
    clearInterval(embeddingTimer);
    clearInterval(refreshTimer);
    volumePool?.stop();
    podPool?.stop();
    providersConfig.stop();
    scheduler.stop();
    void (async () => {
      logger.info('shutting down');
      await running.shutdown();
      await notifications.close();
      await pools.close();
      process.exit(0);
    })();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

async function runBroker(config: Config): Promise<void> {
  requireFor(config, 'broker');
  const authUrl = config.databaseUrlAuth;
  const internalToken = config.internalToken;
  if (authUrl === undefined || internalToken === undefined) {
    throw new ConfigError(['HECTOR_DATABASE_URL_AUTH and HECTOR_INTERNAL_TOKEN: required for broker']);
  }
  const logger = createLogger(config);
  const { db, close } = createDb(authUrl, config.dbPoolMax);
  const reaper = config.sandbox.enabled
    ? createSandboxReaper({
        db,
        k8s: createInClusterK8sClient(),
        clock: systemClock,
        logger,
        namespace: config.sandbox.namespace,
      })
    : undefined;
  const broker = startBroker({
    db,
    clock: systemClock,
    logger,
    internalToken,
    port: config.brokerPort,
    onRpc: reaper?.noteActivity,
  });
  logger.info({ port: broker.port }, 'broker listening');
  const reapTimer = setInterval(() => {
    void reaper?.sweep().catch((err: unknown) => logger.error({ err }, 'sandbox reaper failed'));
  }, REAP_INTERVAL_MS);
  let closing = false;
  const shutdown = (): void => {
    if (closing) {
      return;
    }
    closing = true;
    clearInterval(reapTimer);
    void (async () => {
      logger.info('broker shutting down');
      await broker.stop();
      await close();
      process.exit(0);
    })();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

async function runEgress(config: Config): Promise<void> {
  requireFor(config, 'egress');
  const authUrl = config.databaseUrlAuth;
  if (authUrl === undefined || config.secretKey === undefined) {
    throw new ConfigError(['HECTOR_DATABASE_URL_AUTH and HECTOR_SECRET_KEY: required for egress']);
  }
  const logger = createLogger(config);
  const secretKey = await importSecretKey(config.secretKey);
  const { db, close } = createDb(authUrl, config.dbPoolMax);
  const egress = await startEgress({
    db,
    clock: systemClock,
    logger,
    secretKey,
    audit: createAuditWriter(db, systemClock, logger),
    port: config.egressPort,
    testOriginMap: config.egressTestOriginMap,
  });
  logger.info({ port: egress.port }, 'egress listening');
  let closing = false;
  const shutdown = (): void => {
    if (closing) {
      return;
    }
    closing = true;
    void (async () => {
      logger.info('egress shutting down');
      await egress.stop();
      await close();
      process.exit(0);
    })();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

async function runMigrate(config: Config): Promise<number> {
  requireFor(config, 'migrate');
  const url = config.databaseUrlMigrate;
  if (url === undefined) {
    throw new ConfigError(['HECTOR_DATABASE_URL_MIGRATE: required for migrate']);
  }
  const logger = createLogger(config);
  try {
    await migrate({ url, migrationsDir: config.migrationsDir });
    logger.info('migrations applied');
    return 0;
  } catch (err) {
    logger.error({ err }, 'migrations failed');
    return 1;
  }
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'serve';
  if (command === 'push') {
    process.exit(
      runPushCommand(process.argv.slice(3), {
        out: (line) => process.stdout.write(`${line}\n`),
        err: (line) => process.stderr.write(`${line}\n`),
      }),
    );
  }
  let config: Config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      reportConfigError(err);
      process.exit(1);
    }
    throw err;
  }
  try {
    if (command === 'serve') {
      await serve(config);
      return;
    }
    if (command === 'broker') {
      await runBroker(config);
      return;
    }
    if (command === 'egress') {
      await runEgress(config);
      return;
    }
    if (command === 'migrate') {
      process.exit(await runMigrate(config));
    }
    if (command === 'admin') {
      requireFor(config, 'admin');
      const authUrl = config.databaseUrlAuth;
      if (authUrl === undefined) {
        throw new ConfigError(['HECTOR_DATABASE_URL_AUTH: required for admin']);
      }
      const { db, close } = createDb(authUrl, 2);
      const code = await runAdminCommand(process.argv.slice(3), {
        config,
        db,
        clock: systemClock,
        logger: createLogger(config),
        out: (line) => {
          process.stdout.write(`${line}\n`);
        },
        err: (line) => {
          process.stderr.write(`${line}\n`);
        },
      });
      await close();
      process.exit(code);
    }
    process.stderr.write(`${usage}\n`);
    process.exit(2);
  } catch (err) {
    if (err instanceof ConfigError) {
      reportConfigError(err);
      process.exit(1);
    }
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}

main().catch((err) => {
  process.stderr.write(`${String(err instanceof Error ? (err.stack ?? err.message) : err)}\n`);
  process.exit(1);
});
