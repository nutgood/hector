import { type Clock, HttpError, type Logger } from '@hector/core';
import type { Db } from '@hector/db';
import { generateToken } from '../auth/tokens';
import { isK8sConflict, type K8sClient, type K8sObject } from '../k8s/client';
import { MAX_ONLINE_WAIT_MS } from './broker';
import type { BrokerClient } from './broker-client';
import {
  createSandboxRunner,
  deleteThreadSandboxes,
  findThreadSandbox,
  rotateSandboxToken,
  SANDBOX_CAPABILITIES,
  SANDBOX_WORKSPACE,
} from './store';

export const SANDBOX_UID = 10001;
export const RUNNER_ID_LABEL = 'hector.io/runner-id';
export const SANDBOX_SELECTOR = `app.kubernetes.io/part-of=hector,${RUNNER_ID_LABEL}`;
const CONFIG_DIR = '/etc/hector';
const CONFIG_FILE = 'runner.json';
export const SANDBOX_BROWSER = '/usr/local/bin/chrome-headless-shell';
const FAILED_PHASES = new Set(['Failed', 'Succeeded']);

export interface SandboxSpec {
  namespace: string;
  image: string;
  storageClass: string | undefined;
  serverUrl: string;
  runtimeClassName?: string;
  browserTestOrigins?: readonly string[];
}

export interface SandboxManager {
  bind(input: { ownerId: string; threadId: string }): Promise<string>;
  ensureRunning(runnerId: string, signal?: AbortSignal): Promise<void>;
  destroyForThread(input: { ownerId: string; threadId: string }): Promise<void>;
  stopPod(runnerId: string): Promise<void>;
}

export interface SandboxManagerOptions extends SandboxSpec {
  db: Db;
  k8s: K8sClient;
  broker: BrokerClient;
  clock: Clock;
  logger: Logger;
  connectTimeoutMs?: number;
  pollMs?: number;
}

export function sandboxName(runnerId: string): string {
  return `sandbox-${runnerId}`;
}

function labels(runnerId: string): Record<string, string> {
  return {
    'app.kubernetes.io/part-of': 'hector',
    'app.kubernetes.io/component': 'sandbox',
    [RUNNER_ID_LABEL]: runnerId,
  };
}

function metadata(spec: Pick<SandboxSpec, 'namespace'>, runnerId: string) {
  return { name: sandboxName(runnerId), namespace: spec.namespace, labels: labels(runnerId) };
}

export function sandboxSecret(spec: SandboxSpec, runnerId: string, token: string): K8sObject {
  const config = {
    server: spec.serverUrl,
    runnerId,
    token,
    capabilities: SANDBOX_CAPABILITIES,
    browser: {
      enabled: true,
      executable: SANDBOX_BROWSER,
      ...(spec.browserTestOrigins?.length ? { trustedOrigins: [...spec.browserTestOrigins] } : {}),
    },
  };
  return runnerConfigSecret(spec, runnerId, labels(runnerId), stringifyRunnerConfig(config));
}

export function sandboxPvc(spec: SandboxSpec, runnerId: string): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    metadata: metadata(spec, runnerId),
    spec: {
      accessModes: ['ReadWriteOnce'],
      resources: { requests: { storage: '5Gi' } },
      ...(spec.storageClass === undefined ? {} : { storageClassName: spec.storageClass }),
    },
  };
}

export interface RunnerPodShape {
  labels: Record<string, string>;
  workspace: Record<string, unknown>;
  extraMounts?: Record<string, unknown>[];
  extraVolumes?: Record<string, unknown>[];
  resources: { requests: Record<string, string>; limits: Record<string, string> };
}

export function runnerPod(
  spec: Pick<SandboxSpec, 'namespace' | 'image' | 'runtimeClassName'>,
  runnerId: string,
  shape: RunnerPodShape,
) {
  const name = sandboxName(runnerId);
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: { name, namespace: spec.namespace, labels: shape.labels },
    spec: {
      enableServiceLinks: false,
      automountServiceAccountToken: false,
      restartPolicy: 'Always',
      terminationGracePeriodSeconds: 10,
      ...(spec.runtimeClassName ? { runtimeClassName: spec.runtimeClassName } : {}),
      securityContext: {
        runAsNonRoot: true,
        runAsUser: SANDBOX_UID,
        runAsGroup: SANDBOX_UID,
        fsGroup: SANDBOX_UID,
        seccompProfile: { type: 'RuntimeDefault' },
      },
      containers: [
        {
          name: 'runner',
          image: spec.image,
          imagePullPolicy: 'IfNotPresent',
          args: ['runner', 'run', '--sandbox', '--config', `${CONFIG_DIR}/${CONFIG_FILE}`],
          workingDir: SANDBOX_WORKSPACE,
          env: [{ name: 'HOME', value: SANDBOX_WORKSPACE }],
          securityContext: {
            allowPrivilegeEscalation: false,
            readOnlyRootFilesystem: true,
            capabilities: { drop: ['ALL'] },
          },
          resources: shape.resources,
          volumeMounts: [
            { name: 'workspace', mountPath: SANDBOX_WORKSPACE },
            { name: 'tmp', mountPath: '/tmp' },
            { name: 'config', mountPath: CONFIG_DIR, readOnly: true },
            ...(shape.extraMounts ?? []),
          ],
        },
      ],
      volumes: [
        { name: 'workspace', ...shape.workspace },
        { name: 'tmp', emptyDir: {} },
        {
          name: 'config',
          secret: { secretName: name, defaultMode: 0o440, items: [{ key: CONFIG_FILE, path: CONFIG_FILE }] },
        },
        ...(shape.extraVolumes ?? []),
      ],
    },
  } satisfies K8sObject;
}

export function sandboxPod(spec: SandboxSpec, runnerId: string): K8sObject {
  return runnerPod(spec, runnerId, {
    labels: labels(runnerId),
    workspace: { persistentVolumeClaim: { claimName: sandboxName(runnerId) } },
    resources: { requests: { cpu: '100m', memory: '256Mi' }, limits: { cpu: '2', memory: '2Gi' } },
  });
}

export function runnerConfigSecret(
  spec: Pick<SandboxSpec, 'namespace'>,
  runnerId: string,
  labels: Record<string, string>,
  data: Record<string, string>,
): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: { name: sandboxName(runnerId), namespace: spec.namespace, labels },
    type: 'Opaque',
    stringData: data,
  };
}

export function stringifyRunnerConfig(config: Record<string, unknown>): Record<string, string> {
  return { [CONFIG_FILE]: JSON.stringify(config) };
}

export async function pollUntil(
  check: () => Promise<boolean>,
  timing: { timeoutMs: number; pollMs: number },
  signal?: AbortSignal,
): Promise<boolean> {
  const attempts = Math.max(1, Math.ceil(timing.timeoutMs / timing.pollMs));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    signal?.throwIfAborted();
    if (await check()) return true;
    await Bun.sleep(timing.pollMs);
  }
  return false;
}

export function isPodLive(pod: K8sObject | null): boolean {
  return pod !== null && pod.metadata.deletionTimestamp === undefined && !FAILED_PHASES.has(pod.status?.phase ?? '');
}

export async function isRunnerOnline(broker: BrokerClient, runnerId: string): Promise<boolean> {
  const online = await broker.online().catch(() => new Set<string>());
  return online.has(runnerId);
}

export async function ignoreConflict(create: Promise<K8sObject>): Promise<void> {
  try {
    await create;
  } catch (err) {
    if (!isK8sConflict(err)) throw err;
  }
}

export function unavailable(): HttpError {
  return new HttpError(503, 'unavailable', 'The sandbox could not be started');
}

export function createSandboxManager(opts: SandboxManagerOptions): SandboxManager {
  const { db, k8s, broker, clock, logger, namespace } = opts;
  const connectTimeoutMs = opts.connectTimeoutMs ?? 60_000;
  const pollMs = opts.pollMs ?? 1000;
  const inFlight = new Map<string, Promise<void>>();

  async function launch(runnerId: string, token: string): Promise<void> {
    const name = sandboxName(runnerId);
    await k8s.delete('secrets', namespace, name);
    await k8s.create('secrets', namespace, sandboxSecret(opts, runnerId, token));
    if ((await k8s.get('persistentvolumeclaims', namespace, name)) === null) {
      await ignoreConflict(k8s.create('persistentvolumeclaims', namespace, sandboxPvc(opts, runnerId)));
    }
    await ignoreConflict(k8s.create('pods', namespace, sandboxPod(opts, runnerId)));
  }

  const timing = { timeoutMs: connectTimeoutMs, pollMs };
  const coldStartedAt = new Map<string, number>();

  async function waitPodGone(name: string): Promise<void> {
    if (!(await pollUntil(async () => (await k8s.get('pods', namespace, name)) === null, timing))) throw unavailable();
  }

  async function startPod(runnerId: string): Promise<boolean> {
    const name = sandboxName(runnerId);
    const pod = await k8s.get('pods', namespace, name);
    if (isPodLive(pod)) return false;
    if (pod !== null) {
      if (pod.metadata.deletionTimestamp === undefined) await k8s.delete('pods', namespace, name);
      await waitPodGone(name);
    }
    const token = generateToken('runner');
    if (!(await rotateSandboxToken(db, runnerId, token))) throw new HttpError(404, 'not_found', 'Runner not found');
    await launch(runnerId, token);
    logger.info({ runnerId }, 'sandbox pod created');
    return true;
  }

  async function waitOnline(runnerId: string, signal: AbortSignal | undefined): Promise<boolean> {
    const deadline = clock.now().getTime() + connectTimeoutMs;
    for (;;) {
      signal?.throwIfAborted();
      const remainingMs = deadline - clock.now().getTime();
      if (remainingMs <= 0) return false;
      const waitMs = Math.min(remainingMs, MAX_ONLINE_WAIT_MS);
      try {
        if (await broker.waitForOnline(runnerId, waitMs, signal)) return true;
      } catch (err) {
        signal?.throwIfAborted();
        logger.warn({ err, runnerId }, 'broker online wait failed; retrying');
        await Bun.sleep(Math.min(pollMs, remainingMs));
      }
    }
  }

  async function ensure(runnerId: string, signal: AbortSignal | undefined): Promise<void> {
    const startedAt = clock.now().getTime();
    const recreated = await startPod(runnerId);
    if (await waitOnline(runnerId, signal)) {
      const readyAt = clock.now().getTime();
      const boundAt = coldStartedAt.get(runnerId);
      coldStartedAt.delete(runnerId);
      if (recreated) logger.info({ runnerId, path: 'resume', ms: readyAt - startedAt }, 'sandbox ready');
      else if (boundAt !== undefined) logger.info({ runnerId, path: 'cold', ms: readyAt - boundAt }, 'sandbox ready');
      return;
    }
    logger.warn({ runnerId }, 'sandbox runner did not connect in time; deleting its pod');
    await k8s.delete('pods', namespace, sandboxName(runnerId));
    throw unavailable();
  }

  async function stopPod(runnerId: string): Promise<void> {
    const name = sandboxName(runnerId);
    await k8s.delete('pods', namespace, name);
    await k8s.delete('secrets', namespace, name);
  }

  async function removeResources(runnerId: string): Promise<void> {
    await stopPod(runnerId);
    await k8s.delete('persistentvolumeclaims', namespace, sandboxName(runnerId));
  }

  return {
    async bind({ ownerId, threadId }) {
      const existing = await findThreadSandbox(db, { ownerId, threadId });
      if (existing !== null) return existing;
      const token = generateToken('runner');
      const runnerId = await createSandboxRunner(db, { ownerId, threadId, token, now: clock.now() });
      try {
        await launch(runnerId, token);
      } catch (err) {
        logger.error({ err, runnerId }, 'sandbox creation failed');
        await deleteThreadSandboxes(db, { ownerId, threadId });
        await removeResources(runnerId).catch(() => undefined);
        throw unavailable();
      }
      logger.info({ runnerId, threadId }, 'sandbox created');
      coldStartedAt.set(runnerId, clock.now().getTime());
      return runnerId;
    },
    async ensureRunning(runnerId, signal) {
      let pending = inFlight.get(runnerId);
      if (pending === undefined) {
        pending = ensure(runnerId, signal).finally(() => inFlight.delete(runnerId));
        inFlight.set(runnerId, pending);
      }
      await pending;
    },
    async destroyForThread({ ownerId, threadId }) {
      const ids = await deleteThreadSandboxes(db, { ownerId, threadId });
      for (const runnerId of ids) {
        coldStartedAt.delete(runnerId);
        try {
          await removeResources(runnerId);
          logger.info({ runnerId, threadId }, 'sandbox deleted');
        } catch (err) {
          logger.warn({ err, runnerId }, 'sandbox resources could not be deleted; the reaper will retry');
        }
      }
    },
    stopPod,
  };
}
