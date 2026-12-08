import type { Logger } from '@hector/core';
import { type Db, tryAdvisorySessionLock } from '@hector/db';
import { isK8sConflict, type K8sClient, type K8sObject } from '../k8s/client';
import {
  formatterPod,
  ignoreConflict,
  isPodLive,
  POOL_READY,
  POOL_SELECTOR,
  POOL_STATE_LABEL,
  poolVolumeName,
  poolVolumePvc,
  RUNNER_ID_LABEL,
  type SandboxSpec,
} from './sandbox';

export const POOL_REFILL_TICK_MS = 10_000;
export const POOL_LOCK_KEY = 'hector.sandbox.pool';

export interface VolumePoolOptions
  extends Pick<SandboxSpec, 'namespace' | 'image' | 'storageClass' | 'runtimeClassName'> {
  db: Db;
  k8s: K8sClient;
  logger: Logger;
  target: number;
  tickMs?: number;
}

export interface VolumePool {
  notify(): void;
  stop(): void;
}

function poolState(volume: K8sObject): string | undefined {
  return volume.metadata.labels?.[POOL_STATE_LABEL];
}

async function markReady(k8s: K8sClient, namespace: string, volume: K8sObject): Promise<boolean> {
  const resourceVersion = volume.metadata.resourceVersion;
  if (resourceVersion === undefined) return false;
  try {
    await k8s.patch('persistentvolumeclaims', namespace, volume.metadata.name, {
      metadata: { resourceVersion, labels: { [POOL_STATE_LABEL]: POOL_READY } },
    });
    return true;
  } catch (err) {
    if (isK8sConflict(err)) return false;
    throw err;
  }
}

async function refill(opts: VolumePoolOptions): Promise<void> {
  const { k8s, namespace, logger, target } = opts;
  const volumes = await k8s.list('persistentvolumeclaims', namespace, POOL_SELECTOR);
  let active = 0;
  let ready = 0;
  let completed = 0;
  let started = 0;
  let failed = 0;
  for (const volume of volumes) {
    if (volume.metadata.labels?.[RUNNER_ID_LABEL] !== undefined) continue;
    const name = volume.metadata.name;
    const pod = await k8s.get('pods', namespace, name);
    if (poolState(volume) === POOL_READY) {
      if (pod !== null && !isPodLive(pod)) await k8s.delete('pods', namespace, name);
      active += 1;
      ready += 1;
      continue;
    }
    if (pod === null) {
      await ignoreConflict(k8s.create('pods', namespace, formatterPod(opts, name)));
      started += 1;
      active += 1;
      continue;
    }
    if (!isPodLive(pod)) {
      await k8s.delete('pods', namespace, name);
      if (pod.status?.phase === 'Succeeded' && (await markReady(k8s, namespace, volume))) {
        completed += 1;
        ready += 1;
      } else if (pod.status?.phase !== 'Succeeded') {
        failed += 1;
      }
      active += 1;
      continue;
    }
    active += 1;
  }
  const missing = target - active;
  for (let index = 0; index < missing; index += 1) {
    const name = poolVolumeName();
    await ignoreConflict(k8s.create('persistentvolumeclaims', namespace, poolVolumePvc(opts, name)));
    await ignoreConflict(k8s.create('pods', namespace, formatterPod(opts, name)));
    started += 1;
  }
  if (completed > 0 || started > 0 || failed > 0) {
    logger.info({ ready, target, completed, started, failed }, 'sandbox volume pool refill');
  }
}

export async function refillPoolVolumes(opts: VolumePoolOptions): Promise<void> {
  if (opts.target <= 0) return;
  const lock = await tryAdvisorySessionLock(opts.db, POOL_LOCK_KEY);
  if (lock === null) return;
  try {
    await refill(opts);
  } finally {
    await lock.release();
  }
}

export function startPoolVolumeLoop(opts: VolumePoolOptions): VolumePool {
  let running = false;
  let stopped = false;
  const tick = (): void => {
    if (stopped || running) return;
    running = true;
    void refillPoolVolumes(opts)
      .catch((err: unknown) => opts.logger.warn({ err }, 'sandbox volume pool refill failed'))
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
