import type { Clock, Logger } from '@hector/core';
import { type Db, tryAdvisorySessionLock } from '@hector/db';
import { z } from 'zod';
import { generateToken } from '../auth/tokens';
import type { K8sClient, K8sObject } from '../k8s/client';
import type { BrokerClient } from './broker-client';
import {
  claimPoolVolume,
  ignoreConflict,
  isPodLive,
  POOL_POD_MAX_AGE_MS,
  POOL_POD_ONLINE_TIMEOUT_MS,
  POOL_POD_SELECTOR,
  poolRunnerPod,
  poolRunnerSecret,
  RUNNER_ID_LABEL,
  type SandboxSpec,
  sandboxName,
  sandboxPvc,
} from './sandbox';
import { createPoolRunner, deleteUnclaimedPoolRunner, setWorkspaceClaim } from './store';
import { POOL_REFILL_TICK_MS } from './volume-pool';
export const POOL_POD_LOCK_KEY = 'hector.sandbox.pool.pods';

export interface PodPoolOptions extends SandboxSpec {
  db: Db;
  k8s: K8sClient;
  broker: BrokerClient;
  clock: Clock;
  logger: Logger;
  target: number;
  tickMs?: number;
}

export interface PodPool {
  notify(): void;
  stop(): void;
}

const PodShape = z.looseObject({
  spec: z
    .looseObject({
      containers: z.array(z.looseObject({ image: z.string().optional() })).optional(),
      volumes: z
        .array(z.looseObject({ persistentVolumeClaim: z.looseObject({ claimName: z.string().optional() }).optional() }))
        .optional(),
    })
    .optional(),
});

function runnerIdOf(object: K8sObject): string | undefined {
  return object.metadata.labels?.[RUNNER_ID_LABEL];
}

function poolImage(pod: K8sObject): string | undefined {
  return PodShape.parse(pod).spec?.containers?.[0]?.image;
}

function poolVolumeClaim(pod: K8sObject): string | undefined {
  const volumes = PodShape.parse(pod).spec?.volumes ?? [];
  return volumes.find((volume) => volume.persistentVolumeClaim !== undefined)?.persistentVolumeClaim?.claimName;
}

function createdAt(object: K8sObject): number {
  const parsed = Date.parse(object.metadata.creationTimestamp ?? '');
  return Number.isNaN(parsed) ? 0 : parsed;
}

async function deletePoolPodResources(
  opts: PodPoolOptions,
  pod: K8sObject,
  runnerId: string | undefined,
): Promise<void> {
  const { k8s, namespace } = opts;
  const name = pod.metadata.name;
  await k8s.delete('pods', namespace, name);
  if (runnerId === undefined) return;
  await k8s.delete('secrets', namespace, sandboxName(runnerId));
  const claim = poolVolumeClaim(pod);
  if (claim !== undefined) await k8s.delete('persistentvolumeclaims', namespace, claim);
}

async function recyclePoolPod(opts: PodPoolOptions, pod: K8sObject, reason: string): Promise<boolean> {
  const runnerId = runnerIdOf(pod);
  if (runnerId !== undefined && !(await deleteUnclaimedPoolRunner(opts.db, runnerId))) return false;
  await deletePoolPodResources(opts, pod, runnerId);
  opts.logger.info({ runnerId, pod: pod.metadata.name, reason }, 'sandbox pool pod recycled');
  return true;
}

async function createPoolPod(opts: PodPoolOptions): Promise<void> {
  const { db, k8s, namespace, clock } = opts;
  const token = generateToken('runner');
  const now = clock.now();
  const runnerId = await createPoolRunner(db, { token, now, workspaceClaim: null });
  try {
    const volumeClaim = await claimPoolVolume(k8s, namespace, runnerId);
    if (volumeClaim !== null) await setWorkspaceClaim(db, runnerId, volumeClaim);
    else await ignoreConflict(k8s.create('persistentvolumeclaims', namespace, sandboxPvc(opts, runnerId)));
    await ignoreConflict(k8s.create('secrets', namespace, poolRunnerSecret(opts, runnerId, token)));
    await ignoreConflict(k8s.create('pods', namespace, poolRunnerPod(opts, runnerId, volumeClaim)));
  } catch (err) {
    await deleteUnclaimedPoolRunner(db, runnerId);
    await deletePoolPodResources(opts, { metadata: { name: sandboxName(runnerId) } }, runnerId).catch(() => undefined);
    throw err;
  }
}

function recycleReason(pod: K8sObject, image: string, online: Set<string>, now: number): string | undefined {
  const runnerId = runnerIdOf(pod);
  if (!isPodLive(pod)) return 'dead';
  if (runnerId === undefined) return 'unlabeled';
  if (poolImage(pod) !== image) return 'stale-image';
  if (now - createdAt(pod) > POOL_POD_MAX_AGE_MS) return 'aged-out';
  if (!online.has(runnerId) && now - createdAt(pod) > POOL_POD_ONLINE_TIMEOUT_MS) return 'never-online';
  return undefined;
}

async function refill(opts: PodPoolOptions): Promise<void> {
  const { k8s, namespace, logger, target, clock } = opts;
  const pods = await k8s.list('pods', namespace, POOL_POD_SELECTOR);
  const online = await opts.broker.online().catch(() => new Set<string>());
  const now = clock.now().getTime();
  let ready = 0;
  let recycled = 0;
  for (const pod of pods) {
    const reason = recycleReason(pod, opts.image, online, now);
    if (reason === undefined) {
      ready += 1;
      continue;
    }
    if (reason === 'unlabeled') {
      await k8s.delete('pods', namespace, pod.metadata.name);
      recycled += 1;
      continue;
    }
    if (await recyclePoolPod(opts, pod, reason)) recycled += 1;
    else ready += 1;
  }
  let started = 0;
  for (let index = target - ready; index > 0; index -= 1) {
    try {
      await createPoolPod(opts);
      started += 1;
    } catch (err) {
      logger.warn({ err }, 'sandbox pool pod creation failed');
      break;
    }
  }
  if (recycled > 0 || started > 0) {
    logger.info({ ready, target, recycled, started }, 'sandbox pod pool refill');
  }
}

export async function refillPoolPods(opts: PodPoolOptions): Promise<void> {
  if (opts.target <= 0) return;
  const lock = await tryAdvisorySessionLock(opts.db, POOL_POD_LOCK_KEY);
  if (lock === null) return;
  try {
    await refill(opts);
  } finally {
    await lock.release();
  }
}

export function startPoolPodLoop(opts: PodPoolOptions): PodPool {
  let running = false;
  let stopped = false;
  const tick = (): void => {
    if (stopped || running) return;
    running = true;
    void refillPoolPods(opts)
      .catch((err: unknown) => opts.logger.warn({ err }, 'sandbox pod pool refill failed'))
      .finally(() => {
        running = false;
      });
  };
  tick();
  const timer = setInterval(tick, opts.tickMs ?? POOL_REFILL_TICK_MS);
  return {
    notify: tick,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
