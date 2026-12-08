import type { Clock, Logger } from '@hector/core';
import type { Db } from '@hector/db';
import type { IntegrationManifest } from '@hector/protocol';
import { generateToken } from '../auth/tokens';
import type { K8sClient, K8sObject } from '../k8s/client';
import { DEFAULT_EGRESS_TOKEN_TTL_MS, mintEgressToken, revokeEgressTokens } from '../vault/egress-tokens';
import type { BrokerClient } from './broker-client';
import {
  ignoreConflict,
  isPodLive,
  isRunnerOnline,
  pollUntil,
  RUNNER_ID_LABEL,
  runnerConfigSecret,
  runnerPod,
  SANDBOX_SELECTOR,
  type SandboxSpec,
  sandboxName,
  stringifyRunnerConfig,
  unavailable,
} from './sandbox';
import { deleteIntegrationRunner, findOrCreateIntegrationRunner, rotateSandboxToken, SANDBOX_WORKSPACE } from './store';

export const ROLE_LABEL = 'hector.io/role';
export const INTEGRATION_ROLE = 'integration';
export const INTEGRATION_VERSION_LABEL = 'hector.io/integration-version';
export const INTEGRATION_USER_LABEL = 'hector.io/user-id';
export const INTEGRATION_ID_LABEL = 'hector.io/integration-id';
export const INTEGRATION_SELECTOR = `${SANDBOX_SELECTOR},${ROLE_LABEL}=${INTEGRATION_ROLE}`;
export const INTEGRATION_MCP_SERVER = 'integration';
export const INTEGRATION_APP_DIR = 'app';
const DEFAULT_BUN_COMMAND = '/usr/local/bin/hector';
export const INTEGRATION_POD_MAX_AGE_MS = DEFAULT_EGRESS_TOKEN_TTL_MS - 60 * 60 * 1000;

export interface IntegrationLaunch {
  userId: string;
  integrationId: string;
  name: string;
  versionId: string;
  manifest: IntegrationManifest;
  files: Record<string, string>;
}

export interface IntegrationPodTarget {
  userId: string;
  integrationId: string;
  name: string;
}

export interface IntegrationPods {
  ensure(launch: IntegrationLaunch, signal?: AbortSignal): Promise<string>;
  stop(target: IntegrationPodTarget): Promise<void>;
}

export interface IntegrationPodOptions {
  db: Db;
  k8s: K8sClient;
  broker: BrokerClient;
  clock: Clock;
  logger: Logger;
  namespace: string;
  image: string;
  serverUrl: string;
  egressUrl: string;
  bunCommand?: string;
  runtimeClassName?: string;
  connectTimeoutMs?: number;
  pollMs?: number;
}

export function integrationLabels(runnerId: string, launch: Omit<IntegrationLaunch, 'manifest' | 'files'>) {
  return {
    'app.kubernetes.io/part-of': 'hector',
    'app.kubernetes.io/component': 'integration',
    [ROLE_LABEL]: INTEGRATION_ROLE,
    [RUNNER_ID_LABEL]: runnerId,
    [INTEGRATION_USER_LABEL]: launch.userId,
    [INTEGRATION_ID_LABEL]: launch.integrationId,
    [INTEGRATION_VERSION_LABEL]: launch.versionId,
  };
}

export function fileKey(index: number): string {
  return `file-${index}`;
}

export function integrationServerEnv(egressUrl: string, egressToken: string): Record<string, string> {
  const egress = new URL(egressUrl);
  const proxy = `${egress.protocol}//hector:${encodeURIComponent(egressToken)}@${egress.host}`;
  return {
    // a compiled hector binary runs the entry only when it acts as plain bun
    BUN_BE_BUN: '1',
    HECTOR_EGRESS_URL: egress.origin,
    HECTOR_EGRESS_TOKEN: egressToken,
    HTTPS_PROXY: proxy,
    HTTP_PROXY: proxy,
    NO_PROXY: egress.hostname,
  };
}

export function integrationRunnerConfig(input: {
  serverUrl: string;
  runnerId: string;
  token: string;
  bunCommand: string;
  entry: string;
  env: Record<string, string>;
}): Record<string, unknown> {
  return {
    server: input.serverUrl,
    runnerId: input.runnerId,
    token: input.token,
    capabilities: [],
    allowedDirs: [SANDBOX_WORKSPACE],
    mcp: {
      [INTEGRATION_MCP_SERVER]: {
        command: input.bunCommand,
        args: [input.entry],
        cwd: INTEGRATION_APP_DIR,
        env: input.env,
      },
    },
  };
}

export function integrationPod(
  spec: Pick<SandboxSpec, 'namespace' | 'image' | 'runtimeClassName'>,
  runnerId: string,
  launch: IntegrationLaunch,
): K8sObject {
  const name = sandboxName(runnerId);
  const items = Object.keys(launch.files).map((path, index) => ({ key: fileKey(index), path }));
  return runnerPod(spec, runnerId, {
    labels: integrationLabels(runnerId, launch),
    workspace: { emptyDir: { sizeLimit: '256Mi' } },
    extraMounts: [{ name: 'app', mountPath: `${SANDBOX_WORKSPACE}/${INTEGRATION_APP_DIR}`, readOnly: true }],
    extraVolumes: [{ name: 'app', secret: { secretName: name, defaultMode: 0o440, items } }],
    resources: { requests: { cpu: '50m', memory: '128Mi' }, limits: { cpu: '1', memory: '512Mi' } },
  });
}

export function createIntegrationPods(opts: IntegrationPodOptions): IntegrationPods {
  const { db, k8s, broker, clock, logger, namespace } = opts;
  const timing = { timeoutMs: opts.connectTimeoutMs ?? 60_000, pollMs: opts.pollMs ?? 1000 };
  const bunCommand = opts.bunCommand ?? DEFAULT_BUN_COMMAND;
  const inFlight = new Map<string, Promise<void>>();

  async function removePod(runnerId: string, target: IntegrationPodTarget): Promise<void> {
    await k8s.delete('pods', namespace, sandboxName(runnerId));
    await k8s.delete('secrets', namespace, sandboxName(runnerId));
    await revokeEgressTokens(db, clock, target.userId, target.integrationId);
  }

  async function waitGone(runnerId: string): Promise<void> {
    const name = sandboxName(runnerId);
    const gone = await pollUntil(async () => (await k8s.get('pods', namespace, name)) === null, timing);
    const offline = gone && (await pollUntil(async () => !(await isRunnerOnline(broker, runnerId)), timing));
    if (!offline) throw unavailable();
  }

  async function launch(runnerId: string, input: IntegrationLaunch): Promise<void> {
    const token = generateToken('runner');
    if (!(await rotateSandboxToken(db, runnerId, token))) throw unavailable();
    await revokeEgressTokens(db, clock, input.userId, input.integrationId);
    const egress = await mintEgressToken(db, clock, {
      userId: input.userId,
      integration: input.name,
      integrationId: input.integrationId,
      allowedHosts: input.manifest.allowedHosts,
      versionId: input.versionId,
    });
    const config = integrationRunnerConfig({
      serverUrl: opts.serverUrl,
      runnerId,
      token,
      bunCommand,
      entry: input.manifest.runtime.entry,
      env: integrationServerEnv(opts.egressUrl, egress.token),
    });
    const files = Object.fromEntries(Object.values(input.files).map((content, index) => [fileKey(index), content]));
    const labels = integrationLabels(runnerId, input);
    await k8s.delete('secrets', namespace, sandboxName(runnerId));
    await k8s.create(
      'secrets',
      namespace,
      runnerConfigSecret(opts, runnerId, labels, { ...stringifyRunnerConfig(config), ...files }),
    );
    await ignoreConflict(k8s.create('pods', namespace, integrationPod(opts, runnerId, input)));
    logger.info({ runnerId, integration: input.name, versionId: input.versionId }, 'integration pod created');
  }

  function youngEnough(pod: K8sObject): boolean {
    const created = Date.parse(pod.metadata.creationTimestamp ?? '');
    return Number.isFinite(created) && clock.now().getTime() - created < INTEGRATION_POD_MAX_AGE_MS;
  }

  async function start(runnerId: string, input: IntegrationLaunch, signal: AbortSignal | undefined): Promise<void> {
    const pod = await k8s.get('pods', namespace, sandboxName(runnerId));
    const current =
      pod !== null &&
      isPodLive(pod) &&
      pod.metadata.labels?.[INTEGRATION_VERSION_LABEL] === input.versionId &&
      youngEnough(pod);
    if (!current) {
      if (pod !== null) {
        await removePod(runnerId, input);
        await waitGone(runnerId);
      }
      await launch(runnerId, input);
    }
    if (await pollUntil(() => isRunnerOnline(broker, runnerId), timing, signal)) return;
    logger.warn({ runnerId, integration: input.name }, 'integration runner did not connect in time; deleting its pod');
    await removePod(runnerId, input);
    throw unavailable();
  }

  return {
    async ensure(input, signal) {
      const runnerId = await findOrCreateIntegrationRunner(db, {
        ownerId: input.userId,
        integrationId: input.integrationId,
        token: generateToken('runner'),
        now: clock.now(),
      });
      for (;;) {
        const pending = inFlight.get(runnerId);
        if (pending === undefined) break;
        await pending.catch(() => undefined);
      }
      const started = start(runnerId, input, signal).finally(() => inFlight.delete(runnerId));
      inFlight.set(runnerId, started);
      await started;
      return runnerId;
    },
    async stop(target) {
      const runnerId = await deleteIntegrationRunner(db, {
        ownerId: target.userId,
        integrationId: target.integrationId,
      });
      if (runnerId === null) {
        await revokeEgressTokens(db, clock, target.userId, target.integrationId);
        return;
      }
      await removePod(runnerId, target);
      logger.info({ runnerId, integration: target.name }, 'integration pod removed');
    },
  };
}
