import type { Logger } from '@hector/core';
import { type Db, tryAdvisorySessionLock } from '@hector/db';
import { isK8sConflict, type K8sClient, type K8sObject } from '../k8s/client';
import { type PoolTimerScheduler, startPacedRefillLoop } from './pool-loop';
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

export { POOL_REFILL_TICK_MS } from './pool-loop';
export const POOL_LOCK_KEY = 'hector.sandbox.pool';

// the design paces formatters per schedulable node; the k8s client cannot list nodes yet, so one is in flight in total
const MAX_FORMATTERS_IN_FLIGHT = 1;

export interface VolumePoolOptions
  extends Pick<SandboxSpec, 'namespace' | 'image' | 'storageClass' | 'runtimeClassName'> {
  db: Db;
  k8s: K8sClient;
  logger: Logger;
  target: number;
  tickMs?: number;
  schedule?: PoolTimerScheduler;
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
  let inFlight = 0;
  let completed = 0;
  let started = 0;
  let failed = 0;
  const unformatted: string[] = [];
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
      unformatted.push(name);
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
    inFlight += 1;
    active += 1;
  }
  let room = MAX_FORMATTERS_IN_FLIGHT - inFlight;
  for (const name of unformatted) {
    if (room <= 0) break;
    await ignoreConflict(k8s.create('pods', namespace, formatterPod(opts, name)));
    started += 1;
    room -= 1;
  }
  for (let index = target - active; index > 0 && room > 0; index -= 1) {
    const name = poolVolumeName();
    await ignoreConflict(k8s.create('persistentvolumeclaims', namespace, poolVolumePvc(opts, name)));
    await ignoreConflict(k8s.create('pods', namespace, formatterPod(opts, name)));
    started += 1;
    room -= 1;
  }
  if (completed > 0 || started > 0 || failed > 0) {
    logger.info({ ready, target, inFlight, completed, started, failed }, 'sandbox volume pool refill');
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
  return startPacedRefillLoop({
    tickMs: opts.tickMs,
    schedule: opts.schedule,
    refill: () => refillPoolVolumes(opts),
    onFail: (err: unknown) => opts.logger.warn({ err }, 'sandbox volume pool refill failed'),
  });
}
