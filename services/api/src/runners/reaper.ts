import type { Clock, Logger } from '@hector/core';
import type { Db } from '@hector/db';
import type { K8sClient, K8sObject } from '../k8s/client';
import { RUNNER_ID_LABEL, SANDBOX_SELECTOR, sandboxName } from './sandbox';
import { activeSandboxRunners } from './store';

export const SANDBOX_IDLE_MS = 30 * 60 * 1000;
export const REAP_INTERVAL_MS = 5 * 60 * 1000;

export interface SandboxReaper {
  noteActivity(runnerId: string): void;
  sweep(): Promise<{ stopped: string[]; orphaned: string[] }>;
}

export interface ReaperOptions {
  db: Db;
  k8s: K8sClient;
  clock: Clock;
  logger: Logger;
  namespace: string;
  idleMs?: number;
}

function runnerIdOf(object: K8sObject): string | undefined {
  return object.metadata.labels?.[RUNNER_ID_LABEL];
}

function createdAt(object: K8sObject): number {
  const parsed = Date.parse(object.metadata.creationTimestamp ?? '');
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function createSandboxReaper(opts: ReaperOptions): SandboxReaper {
  const { db, k8s, clock, logger, namespace } = opts;
  const idleMs = opts.idleMs ?? SANDBOX_IDLE_MS;
  const startedAt = clock.now().getTime();
  const lastActivity = new Map<string, number>();

  const idleSince = (pod: K8sObject, runnerId: string): number =>
    Math.max(startedAt, createdAt(pod), lastActivity.get(runnerId) ?? 0);

  async function stop(runnerId: string): Promise<void> {
    await k8s.delete('pods', namespace, sandboxName(runnerId));
    await k8s.delete('secrets', namespace, sandboxName(runnerId));
  }

  return {
    noteActivity(runnerId) {
      lastActivity.set(runnerId, clock.now().getTime());
    },
    async sweep() {
      const [pods, claims] = await Promise.all([
        k8s.list('pods', namespace, SANDBOX_SELECTOR),
        k8s.list('persistentvolumeclaims', namespace, SANDBOX_SELECTOR),
      ]);
      const ids = [...new Set([...pods, ...claims].flatMap((object) => runnerIdOf(object) ?? []))];
      const active = await activeSandboxRunners(db, ids);
      const now = clock.now().getTime();
      const stopped: string[] = [];
      const orphaned: string[] = [];
      for (const runnerId of ids) {
        if (active.has(runnerId)) continue;
        await stop(runnerId);
        await k8s.delete('persistentvolumeclaims', namespace, sandboxName(runnerId));
        lastActivity.delete(runnerId);
        orphaned.push(runnerId);
      }
      for (const pod of pods) {
        const runnerId = runnerIdOf(pod);
        if (runnerId === undefined || !active.has(runnerId)) continue;
        if (now - idleSince(pod, runnerId) < idleMs) continue;
        await stop(runnerId);
        lastActivity.delete(runnerId);
        stopped.push(runnerId);
      }
      if (stopped.length > 0 || orphaned.length > 0) logger.info({ stopped, orphaned }, 'sandbox reaper swept');
      return { stopped, orphaned };
    },
  };
}
