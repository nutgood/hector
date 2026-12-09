import { type Clock, HttpError, type Logger } from '@hector/core';
import type { Db } from '@hector/db';
import { generateToken } from '../auth/tokens';
import { isK8sConflict, type K8sClient, type K8sObject, type K8sResource } from '../k8s/client';
import { MAX_ONLINE_WAIT_MS } from './broker';
import type { BrokerClient } from './broker-client';
import {
  type ClaimedPoolRunner,
  claimPoolRunner,
  createSandboxRunner,
  deleteThreadSandboxes,
  findThreadSandbox,
  findWorkspaceClaim,
  rotateSandboxToken,
  SANDBOX_CAPABILITIES,
  SANDBOX_WORKSPACE,
  setWorkspaceClaim,
} from './store';

export const SANDBOX_UID = 10001;
export const RUNNER_ID_LABEL = 'hector.io/runner-id';
export const SANDBOX_SELECTOR = `app.kubernetes.io/part-of=hector,${RUNNER_ID_LABEL}`;
export const POOL_LABEL = 'hector.io/pool';
export const POOL_VOLUME = 'volume';
export const POOL_POD = 'pod';
export const POOL_STATE_LABEL = 'hector.io/pool-state';
export const POOL_READY = 'ready';
export const POOL_SELECTOR = `app.kubernetes.io/part-of=hector,${POOL_LABEL}=${POOL_VOLUME}`;
export const POOL_READY_SELECTOR = `${POOL_SELECTOR},${POOL_STATE_LABEL}=${POOL_READY}`;
export const POOL_POD_SELECTOR = `app.kubernetes.io/part-of=hector,${POOL_LABEL}=${POOL_POD}`;
export const POOL_POD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const POOL_POD_ONLINE_TIMEOUT_MS = 2 * 60 * 1000;
const CONFIG_DIR = '/etc/hector';
const CONFIG_FILE = 'runner.json';
export const SANDBOX_BROWSER = '/usr/local/bin/chrome-headless-shell';
export const SANDBOX_STORAGE = '20Gi';
const NIX_MOUNT = '/nix';
const NIX_SUBPATH = '.nix';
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
  poolVolumes?: boolean;
  poolPods?: boolean;
  onVolumeClaimed?(): void;
  onPoolClaimed?(): void;
}

export function sandboxName(runnerId: string): string {
  return `sandbox-${runnerId}`;
}

export function poolVolumeName(): string {
  return `pool-${crypto.randomUUID()}`;
}

export function sandboxLabels(runnerId: string): Record<string, string> {
  return {
    'app.kubernetes.io/part-of': 'hector',
    'app.kubernetes.io/component': 'sandbox',
    [RUNNER_ID_LABEL]: runnerId,
  };
}

function metadata(spec: Pick<SandboxSpec, 'namespace'>, runnerId: string) {
  return { name: sandboxName(runnerId), namespace: spec.namespace, labels: sandboxLabels(runnerId) };
}

function runnerConfig(spec: SandboxSpec, runnerId: string, token: string): Record<string, unknown> {
  return {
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
}

export function poolRunnerLabels(runnerId: string): Record<string, string> {
  return { ...sandboxLabels(runnerId), [POOL_LABEL]: POOL_POD };
}

export function poolRunnerSecret(spec: SandboxSpec, runnerId: string, token: string): K8sObject {
  return runnerConfigSecret(
    spec,
    runnerId,
    poolRunnerLabels(runnerId),
    stringifyRunnerConfig(runnerConfig(spec, runnerId, token)),
  );
}

export function sandboxSecret(spec: SandboxSpec, runnerId: string, token: string): K8sObject {
  return runnerConfigSecret(
    spec,
    runnerId,
    sandboxLabels(runnerId),
    stringifyRunnerConfig(runnerConfig(spec, runnerId, token)),
  );
}

export function sandboxPvc(spec: SandboxSpec, runnerId: string): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    metadata: metadata(spec, runnerId),
    spec: {
      accessModes: ['ReadWriteOnce'],
      resources: { requests: { storage: SANDBOX_STORAGE } },
      ...(spec.storageClass === undefined ? {} : { storageClassName: spec.storageClass }),
    },
  };
}

export function poolVolumePvc(spec: Pick<SandboxSpec, 'namespace' | 'storageClass'>, name: string): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    metadata: {
      name,
      namespace: spec.namespace,
      labels: { 'app.kubernetes.io/part-of': 'hector', [POOL_LABEL]: POOL_VOLUME },
    },
    spec: {
      accessModes: ['ReadWriteOnce'],
      resources: { requests: { storage: SANDBOX_STORAGE } },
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
  nix?: boolean;
}

export const SANDBOX_POD_SECURITY_CONTEXT = {
  runAsNonRoot: true,
  runAsUser: SANDBOX_UID,
  runAsGroup: SANDBOX_UID,
  fsGroup: SANDBOX_UID,
  seccompProfile: { type: 'RuntimeDefault' },
};

export const SANDBOX_CONTAINER_SECURITY_CONTEXT = {
  allowPrivilegeEscalation: false,
  readOnlyRootFilesystem: true,
  capabilities: { drop: ['ALL'] },
};

const NIX_DIR_RESOURCES = { requests: { cpu: '10m', memory: '32Mi' }, limits: { cpu: '200m', memory: '128Mi' } };

function nixDirInitContainer(image: string) {
  return {
    name: 'nix-dir',
    image,
    imagePullPolicy: 'IfNotPresent',
    // kubelet would otherwise create the subPath directory as root and nix could not write it
    command: ['install', '-d', `${SANDBOX_WORKSPACE}/${NIX_SUBPATH}`],
    securityContext: SANDBOX_CONTAINER_SECURITY_CONTEXT,
    resources: NIX_DIR_RESOURCES,
    volumeMounts: [{ name: 'workspace', mountPath: SANDBOX_WORKSPACE }],
  };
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
      securityContext: SANDBOX_POD_SECURITY_CONTEXT,
      ...(shape.nix === true ? { initContainers: [nixDirInitContainer(spec.image)] } : {}),
      containers: [
        {
          name: 'runner',
          image: spec.image,
          imagePullPolicy: 'IfNotPresent',
          args: ['runner', 'run', '--sandbox', '--config', `${CONFIG_DIR}/${CONFIG_FILE}`],
          workingDir: SANDBOX_WORKSPACE,
          env: [{ name: 'HOME', value: SANDBOX_WORKSPACE }],
          securityContext: SANDBOX_CONTAINER_SECURITY_CONTEXT,
          resources: shape.resources,
          volumeMounts: [
            { name: 'workspace', mountPath: SANDBOX_WORKSPACE },
            ...(shape.nix === true ? [{ name: 'workspace', mountPath: NIX_MOUNT, subPath: NIX_SUBPATH }] : []),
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

const SANDBOX_POD_RESOURCES = { requests: { cpu: '100m', memory: '256Mi' }, limits: { cpu: '2', memory: '2Gi' } };

export function sandboxPod(spec: SandboxSpec, runnerId: string, workspaceClaim?: string | null): K8sObject {
  return runnerPod(spec, runnerId, {
    labels: sandboxLabels(runnerId),
    workspace: { persistentVolumeClaim: { claimName: workspaceClaim ?? sandboxName(runnerId) } },
    resources: SANDBOX_POD_RESOURCES,
    nix: true,
  });
}

export function poolRunnerPod(spec: SandboxSpec, runnerId: string, workspaceClaim?: string | null): K8sObject {
  return runnerPod(spec, runnerId, {
    labels: poolRunnerLabels(runnerId),
    workspace: { persistentVolumeClaim: { claimName: workspaceClaim ?? sandboxName(runnerId) } },
    resources: SANDBOX_POD_RESOURCES,
    nix: true,
  });
}

export function formatterPod(
  spec: Pick<SandboxSpec, 'namespace' | 'image' | 'runtimeClassName'>,
  name: string,
): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      name,
      namespace: spec.namespace,
      labels: { 'app.kubernetes.io/part-of': 'hector', [POOL_LABEL]: POOL_VOLUME },
    },
    spec: {
      enableServiceLinks: false,
      automountServiceAccountToken: false,
      restartPolicy: 'Never',
      terminationGracePeriodSeconds: 10,
      ...(spec.runtimeClassName ? { runtimeClassName: spec.runtimeClassName } : {}),
      securityContext: SANDBOX_POD_SECURITY_CONTEXT,
      containers: [
        {
          name: 'formatter',
          image: spec.image,
          imagePullPolicy: 'IfNotPresent',
          args: ['runner', 'format-workspace'],
          workingDir: SANDBOX_WORKSPACE,
          securityContext: SANDBOX_CONTAINER_SECURITY_CONTEXT,
          resources: { requests: { cpu: '50m', memory: '64Mi' }, limits: { cpu: '1', memory: '256Mi' } },
          volumeMounts: [{ name: 'workspace', mountPath: SANDBOX_WORKSPACE }],
        },
      ],
      volumes: [{ name: 'workspace', persistentVolumeClaim: { claimName: name } }],
    },
  } satisfies K8sObject;
}

export async function claimPoolVolume(k8s: K8sClient, namespace: string, runnerId: string): Promise<string | null> {
  const ready = await k8s.list('persistentvolumeclaims', namespace, POOL_READY_SELECTOR);
  for (const volume of ready) {
    const resourceVersion = volume.metadata.resourceVersion;
    const name = volume.metadata.name;
    if (resourceVersion === undefined) continue;
    try {
      await k8s.patch('persistentvolumeclaims', namespace, name, {
        metadata: {
          resourceVersion,
          labels: { ...sandboxLabels(runnerId), [POOL_STATE_LABEL]: null },
        },
      });
      return name;
    } catch (err) {
      if (!isK8sConflict(err)) throw err;
    }
  }
  return null;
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

  async function launch(runnerId: string, token: string, workspaceClaim: string | null): Promise<void> {
    const name = sandboxName(runnerId);
    await k8s.delete('secrets', namespace, name);
    await k8s.create('secrets', namespace, sandboxSecret(opts, runnerId, token));
    if (workspaceClaim === null && (await k8s.get('persistentvolumeclaims', namespace, name)) === null) {
      await ignoreConflict(k8s.create('persistentvolumeclaims', namespace, sandboxPvc(opts, runnerId)));
    }
    await ignoreConflict(k8s.create('pods', namespace, sandboxPod(opts, runnerId, workspaceClaim)));
  }

  const timing = { timeoutMs: connectTimeoutMs, pollMs };
  const boundRunners = new Map<string, { startedAt: number; path: 'cold' | 'adopted' }>();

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
    await launch(runnerId, token, await findWorkspaceClaim(db, runnerId));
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
      const bound = boundRunners.get(runnerId);
      boundRunners.delete(runnerId);
      if (recreated) logger.info({ runnerId, path: 'resume', ms: readyAt - startedAt }, 'sandbox ready');
      else if (bound !== undefined)
        logger.info({ runnerId, path: bound.path, ms: readyAt - bound.startedAt }, 'sandbox ready');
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

  async function removeResources(runnerId: string, workspaceClaim: string | null): Promise<void> {
    await stopPod(runnerId);
    await k8s.delete('persistentvolumeclaims', namespace, workspaceClaim ?? sandboxName(runnerId));
  }

  async function releasePoolLabels(runnerId: string, workspaceClaim: string | null): Promise<void> {
    const name = sandboxName(runnerId);
    const targets: [K8sResource, string][] = [
      ['pods', name],
      ['secrets', name],
      ['persistentvolumeclaims', workspaceClaim ?? name],
    ];
    for (const [resource, target] of targets) {
      try {
        await k8s.patch(resource, namespace, target, { metadata: { labels: { [POOL_LABEL]: null } } });
      } catch (err) {
        logger.warn({ err, runnerId, resource }, 'pool labels could not be removed after a pool claim');
      }
    }
  }

  async function claimWarmRunner(ownerId: string, threadId: string): Promise<ClaimedPoolRunner | null> {
    const online = await broker.online().catch(() => new Set<string>());
    const claimed = await claimPoolRunner(db, { ownerId, threadId, onlineIds: [...online] });
    if (claimed === null) return null;
    await releasePoolLabels(claimed.id, claimed.workspaceClaim);
    return claimed;
  }

  async function adoptPoolRunner(ownerId: string, threadId: string): Promise<ClaimedPoolRunner | null> {
    const claimed = await claimPoolRunner(db, { ownerId, threadId, onlineIds: null });
    if (claimed === null) return null;
    const pod = await k8s.get('pods', namespace, sandboxName(claimed.id)).catch(() => null);
    if (isPodLive(pod)) {
      await releasePoolLabels(claimed.id, claimed.workspaceClaim);
      return claimed;
    }
    logger.warn({ runnerId: claimed.id, threadId }, 'pool runner had no live pod; using the cold path');
    await deleteThreadSandboxes(db, { ownerId, threadId });
    await removeResources(claimed.id, claimed.workspaceClaim).catch(() => undefined);
    return null;
  }

  return {
    async bind({ ownerId, threadId }) {
      const existing = await findThreadSandbox(db, { ownerId, threadId });
      if (existing !== null) return existing;
      const bindStartedAt = clock.now().getTime();
      if (opts.poolPods === true) {
        const claimed = await claimWarmRunner(ownerId, threadId).catch((err: unknown) => {
          logger.warn({ err, threadId }, 'warm sandbox claim failed; using the cold path');
          return null;
        });
        if (claimed !== null) {
          opts.onPoolClaimed?.();
          logger.info(
            { runnerId: claimed.id, threadId, path: 'warm', ms: clock.now().getTime() - bindStartedAt },
            'sandbox ready',
          );
          return claimed.id;
        }
        const adopted = await adoptPoolRunner(ownerId, threadId).catch((err: unknown) => {
          logger.warn({ err, threadId }, 'pool runner adoption failed; using the cold path');
          return null;
        });
        if (adopted !== null) {
          opts.onPoolClaimed?.();
          boundRunners.set(adopted.id, { startedAt: bindStartedAt, path: 'adopted' });
          return adopted.id;
        }
      }
      const token = generateToken('runner');
      const runnerId = await createSandboxRunner(db, { ownerId, threadId, token, now: clock.now() });
      let workspaceClaim: string | null = null;
      if (opts.poolVolumes === true) {
        workspaceClaim = await claimPoolVolume(k8s, namespace, runnerId).catch((err: unknown) => {
          logger.warn({ err, runnerId }, 'sandbox volume pool claim failed; using a fresh volume');
          return null;
        });
        if (workspaceClaim !== null && !(await setWorkspaceClaim(db, runnerId, workspaceClaim))) {
          await k8s.delete('persistentvolumeclaims', namespace, workspaceClaim);
          workspaceClaim = null;
        } else if (workspaceClaim !== null) {
          opts.onVolumeClaimed?.();
        }
      }
      try {
        await launch(runnerId, token, workspaceClaim);
      } catch (err) {
        logger.error({ err, runnerId }, 'sandbox creation failed');
        await deleteThreadSandboxes(db, { ownerId, threadId });
        await removeResources(runnerId, workspaceClaim).catch(() => undefined);
        throw unavailable();
      }
      logger.info({ runnerId, threadId, poolVolume: workspaceClaim !== null }, 'sandbox created');
      boundRunners.set(runnerId, { startedAt: clock.now().getTime(), path: 'cold' });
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
      const deleted = await deleteThreadSandboxes(db, { ownerId, threadId });
      for (const { id, workspaceClaim } of deleted) {
        boundRunners.delete(id);
        try {
          await removeResources(id, workspaceClaim);
          logger.info({ runnerId: id, threadId }, 'sandbox deleted');
        } catch (err) {
          logger.warn({ err, runnerId: id }, 'sandbox resources could not be deleted; the reaper will retry');
        }
      }
    },
    stopPod,
  };
}
