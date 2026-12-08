import { type Clock, HttpError, type Logger } from '@hector/core';
import type { Db } from '@hector/db';
import { generateToken } from '../auth/tokens';
import { isK8sConflict, type K8sClient, type K8sObject } from '../k8s/client';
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
}

export interface SandboxManager {
  bind(input: { ownerId: string; threadId: string }): Promise<string>;
  ensureRunning(runnerId: string, signal?: AbortSignal): Promise<void>;
  destroyForThread(input: { ownerId: string; threadId: string }): Promise<void>;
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

function metadata(spec: SandboxSpec, runnerId: string) {
  return { name: sandboxName(runnerId), namespace: spec.namespace, labels: labels(runnerId) };
}

export function sandboxSecret(spec: SandboxSpec, runnerId: string, token: string): K8sObject {
  const config = {
    server: spec.serverUrl,
    runnerId,
    token,
    capabilities: SANDBOX_CAPABILITIES,
    browser: { enabled: true, executable: SANDBOX_BROWSER },
  };
  return {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: metadata(spec, runnerId),
    type: 'Opaque',
    stringData: { [CONFIG_FILE]: JSON.stringify(config) },
  };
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

export function sandboxPod(spec: SandboxSpec, runnerId: string): K8sObject {
  const name = sandboxName(runnerId);
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: metadata(spec, runnerId),
    spec: {
      enableServiceLinks: false,
      automountServiceAccountToken: false,
      restartPolicy: 'Always',
      terminationGracePeriodSeconds: 10,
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
          resources: {
            requests: { cpu: '100m', memory: '256Mi' },
            limits: { cpu: '2', memory: '2Gi' },
          },
          volumeMounts: [
            { name: 'workspace', mountPath: SANDBOX_WORKSPACE },
            { name: 'tmp', mountPath: '/tmp' },
            { name: 'config', mountPath: CONFIG_DIR, readOnly: true },
          ],
        },
      ],
      volumes: [
        { name: 'workspace', persistentVolumeClaim: { claimName: name } },
        { name: 'tmp', emptyDir: {} },
        { name: 'config', secret: { secretName: name, defaultMode: 0o440 } },
      ],
    },
  };
}

async function ignoreConflict(create: Promise<K8sObject>): Promise<void> {
  try {
    await create;
  } catch (err) {
    if (!isK8sConflict(err)) throw err;
  }
}

function unavailable(): HttpError {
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

  async function waitPodGone(name: string): Promise<void> {
    const attempts = Math.max(1, Math.ceil(connectTimeoutMs / pollMs));
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if ((await k8s.get('pods', namespace, name)) === null) return;
      await Bun.sleep(pollMs);
    }
    throw unavailable();
  }

  async function startPod(runnerId: string): Promise<void> {
    const name = sandboxName(runnerId);
    const pod = await k8s.get('pods', namespace, name);
    const terminating = pod?.metadata.deletionTimestamp !== undefined;
    if (pod !== null && !terminating && !FAILED_PHASES.has(pod.status?.phase ?? '')) return;
    if (pod !== null) {
      if (!terminating) await k8s.delete('pods', namespace, name);
      await waitPodGone(name);
    }
    const token = generateToken('runner');
    if (!(await rotateSandboxToken(db, runnerId, token))) throw new HttpError(404, 'not_found', 'Runner not found');
    await launch(runnerId, token);
    logger.info({ runnerId }, 'sandbox pod created');
  }

  async function waitOnline(runnerId: string, signal: AbortSignal | undefined): Promise<boolean> {
    const attempts = Math.max(1, Math.ceil(connectTimeoutMs / pollMs));
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      signal?.throwIfAborted();
      const online = await broker.online().catch(() => new Set<string>());
      if (online.has(runnerId)) return true;
      await Bun.sleep(pollMs);
    }
    return false;
  }

  async function ensure(runnerId: string, signal: AbortSignal | undefined): Promise<void> {
    await startPod(runnerId);
    if (await waitOnline(runnerId, signal)) return;
    logger.warn({ runnerId }, 'sandbox runner did not connect in time; deleting its pod');
    await k8s.delete('pods', namespace, sandboxName(runnerId));
    throw unavailable();
  }

  async function removeResources(runnerId: string): Promise<void> {
    const name = sandboxName(runnerId);
    await k8s.delete('pods', namespace, name);
    await k8s.delete('secrets', namespace, name);
    await k8s.delete('persistentvolumeclaims', namespace, name);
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
        try {
          await removeResources(runnerId);
          logger.info({ runnerId, threadId }, 'sandbox deleted');
        } catch (err) {
          logger.warn({ err, runnerId }, 'sandbox resources could not be deleted; the reaper will retry');
        }
      }
    },
  };
}
