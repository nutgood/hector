import type { Clock, Logger } from '@hector/core';
import type { Db } from '@hector/db';
import type { K8sClient, K8sObject } from '../k8s/client';
import { revokeEgressTokens } from '../vault/egress-tokens';
import { INTEGRATION_ID_LABEL, INTEGRATION_ROLE, INTEGRATION_USER_LABEL, ROLE_LABEL } from './integration-pods';
import {
  isPodLive,
  POOL_LABEL,
  POOL_POD,
  POOL_SELECTOR,
  RUNNER_ID_LABEL,
  SANDBOX_SELECTOR,
  sandboxName,
} from './sandbox';
import { activeSandboxRunners } from './store';

export const SANDBOX_IDLE_MS = 30 * 60 * 1000;
export const INTEGRATION_IDLE_MS = 15 * 60 * 1000;
export const REAP_INTERVAL_MS = 5 * 60 * 1000;
export const FORMATTER_MAX_AGE_MS = 5 * 60 * 1000;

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
  integrationIdleMs?: number;
}

function runnerIdOf(object: K8sObject): string | undefined {
  return object.metadata.labels?.[RUNNER_ID_LABEL];
}

function createdAt(object: K8sObject): number {
  const parsed = Date.parse(object.metadata.creationTimestamp ?? '');
  return Number.isNaN(parsed) ? 0 : parsed;
}

function isIntegration(object: K8sObject | undefined): boolean {
  return object?.metadata.labels?.[ROLE_LABEL] === INTEGRATION_ROLE;
}

function isPoolPod(object: K8sObject): boolean {
  return object.metadata.labels?.[POOL_LABEL] === POOL_POD;
}

export function createSandboxReaper(opts: ReaperOptions): SandboxReaper {
  const { db, k8s, clock, logger, namespace } = opts;
  const idleMs = opts.idleMs ?? SANDBOX_IDLE_MS;
  const integrationIdleMs = opts.integrationIdleMs ?? INTEGRATION_IDLE_MS;
  const startedAt = clock.now().getTime();
  const lastActivity = new Map<string, number>();

  const idleSince = (pod: K8sObject, runnerId: string): number =>
    Math.max(startedAt, createdAt(pod), lastActivity.get(runnerId) ?? 0);

  async function stop(runnerId: string, pod: K8sObject | undefined): Promise<void> {
    await k8s.delete('pods', namespace, sandboxName(runnerId));
    await k8s.delete('secrets', namespace, sandboxName(runnerId));
    const userId = pod?.metadata.labels?.[INTEGRATION_USER_LABEL];
    const integrationId = pod?.metadata.labels?.[INTEGRATION_ID_LABEL];
    if (isIntegration(pod) && userId !== undefined && integrationId !== undefined) {
      await revokeEgressTokens(db, clock, userId, integrationId);
    }
  }

  return {
    noteActivity(runnerId) {
      lastActivity.set(runnerId, clock.now().getTime());
    },
    async sweep() {
      const [allPods, allClaims, formatters] = await Promise.all([
        k8s.list('pods', namespace, SANDBOX_SELECTOR),
        k8s.list('persistentvolumeclaims', namespace, SANDBOX_SELECTOR),
        k8s.list('pods', namespace, POOL_SELECTOR),
      ]);
      const pods = allPods.filter((pod) => !isPoolPod(pod));
      const claims = allClaims.filter((claim) => !isPoolPod(claim));
      const podsByRunner = new Map<string, K8sObject>();
      for (const pod of pods) {
        const runnerId = runnerIdOf(pod);
        if (runnerId !== undefined) podsByRunner.set(runnerId, pod);
      }
      const claimsByRunner = new Map<string, K8sObject[]>();
      for (const claim of claims) {
        const runnerId = runnerIdOf(claim);
        if (runnerId === undefined) continue;
        const list = claimsByRunner.get(runnerId);
        if (list === undefined) claimsByRunner.set(runnerId, [claim]);
        else list.push(claim);
      }
      const ids = [...new Set([...pods, ...claims].flatMap((object) => runnerIdOf(object) ?? []))];
      const active = await activeSandboxRunners(db, ids);
      const now = clock.now().getTime();
      const stopped: string[] = [];
      const orphaned: string[] = [];
      for (const runnerId of ids) {
        if (active.has(runnerId)) continue;
        await stop(runnerId, podsByRunner.get(runnerId));
        await k8s.delete('persistentvolumeclaims', namespace, sandboxName(runnerId));
        for (const claim of claimsByRunner.get(runnerId) ?? []) {
          await k8s.delete('persistentvolumeclaims', namespace, claim.metadata.name);
        }
        lastActivity.delete(runnerId);
        orphaned.push(runnerId);
      }
      for (const pod of pods) {
        const runnerId = runnerIdOf(pod);
        if (runnerId === undefined || !active.has(runnerId)) continue;
        const limit = isIntegration(pod) ? integrationIdleMs : idleMs;
        if (now - idleSince(pod, runnerId) < limit) continue;
        await stop(runnerId, pod);
        lastActivity.delete(runnerId);
        stopped.push(runnerId);
      }
      for (const pod of formatters) {
        if (isPodLive(pod) && now - createdAt(pod) < FORMATTER_MAX_AGE_MS) continue;
        await k8s.delete('pods', namespace, pod.metadata.name);
      }
      if (stopped.length > 0 || orphaned.length > 0) logger.info({ stopped, orphaned }, 'sandbox reaper swept');
      return { stopped, orphaned };
    },
  };
}
