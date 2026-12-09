import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock, systemClock } from '@hector/core';
import { eq, runners, tryAdvisorySessionLock } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { K8sClient, K8sObject, K8sResource } from '../k8s/client';
import { createFakeK8s, type FakeK8s, type FakeK8sHooks } from '../k8s/fake-client';
import { createPoolTimers, testDeps, testInternalToken } from '../test-helpers';
import { seedUser } from '../test-seed';
import { type RunningBroker, startBroker } from './broker';
import { createBrokerClient } from './broker-client';
import { createSandboxReaper, FORMATTER_MAX_AGE_MS, SANDBOX_IDLE_MS, type SandboxReaper } from './reaper';
import {
  claimPoolVolume,
  createSandboxManager,
  formatterPod,
  POOL_LABEL,
  POOL_READY,
  POOL_SELECTOR,
  POOL_STATE_LABEL,
  poolVolumePvc,
  RUNNER_ID_LABEL,
  type SandboxManager,
  sandboxName,
} from './sandbox';
import { createSandboxRunner } from './store';
import { connectTestRunner, type TestRunner } from './test-runner';
import { POOL_LOCK_KEY, refillPoolVolumes, startPoolVolumeLoop, type VolumePoolOptions } from './volume-pool';

const TIMEOUT_MS = 60_000;
const NAMESPACE = 'hector-sandbox';
const IMAGE = 'hector-sandbox:test';

let tdb: TestDatabase;
let broker: RunningBroker;
let brokerUrl: string;
const clusterClock = new FakeClock();
const pods = new Map<string, TestRunner>();

function runnerConfigOf(secret: unknown): { server: string; runnerId: string; token: string } | undefined {
  const data = (secret as { stringData?: Record<string, string> } | undefined)?.stringData?.['runner.json'];
  return data === undefined ? undefined : (JSON.parse(data) as { server: string; runnerId: string; token: string });
}

function bootingFakeK8s(): FakeK8s {
  let fake: FakeK8s;
  const hooks: FakeK8sHooks = {
    onCreate: (resource: K8sResource, object: K8sObject) => {
      if (resource !== 'pods') return;
      const config = runnerConfigOf(fake.find('secrets', object.metadata.name));
      if (config === undefined) return;
      const runner = connectTestRunner({
        url: `${config.server.replace(/^http/, 'ws')}/runner/ws`,
        token: config.token,
        runnerId: config.runnerId,
        capabilities: ['shell', 'fs'],
        allowedDirs: ['/workspace'],
        exec: () => ({ chunks: [], value: { exitCode: 0 } }),
      });
      pods.set(config.runnerId, runner);
    },
    onDelete: (resource: K8sResource, object: K8sObject) => {
      const runnerId = object.metadata.labels?.[RUNNER_ID_LABEL];
      if (resource !== 'pods' || runnerId === undefined) return;
      pods.get(runnerId)?.close();
      pods.delete(runnerId);
    },
  };
  fake = createFakeK8s(clusterClock, hooks);
  return fake;
}

function readyVolume(name: string) {
  return {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    metadata: {
      name,
      labels: { 'app.kubernetes.io/part-of': 'hector', [POOL_LABEL]: 'volume', [POOL_STATE_LABEL]: POOL_READY },
    },
  };
}

async function seedReadyVolumes(fake: FakeK8s, names: string[]): Promise<void> {
  for (const name of names) await fake.create('persistentvolumeclaims', NAMESPACE, readyVolume(name));
}

function managerFor(fake: FakeK8s, opts: { poolVolumes?: boolean; onVolumeClaimed?: () => void } = {}): SandboxManager {
  return createSandboxManager({
    db: tdb.auth,
    k8s: fake,
    broker: createBrokerClient({ url: brokerUrl, token: testInternalToken }),
    clock: systemClock,
    logger: testDeps().deps.logger,
    namespace: NAMESPACE,
    image: IMAGE,
    storageClass: undefined,
    serverUrl: brokerUrl,
    pollMs: 20,
    connectTimeoutMs: 5000,
    ...opts,
  });
}

function poolOptsFor(fake: FakeK8s, target: number): VolumePoolOptions {
  return {
    db: tdb.auth,
    k8s: fake,
    logger: testDeps().deps.logger,
    namespace: NAMESPACE,
    image: IMAGE,
    storageClass: undefined,
    target,
  };
}

function reaperFor(fake: FakeK8s): SandboxReaper {
  return createSandboxReaper({
    db: tdb.auth,
    k8s: fake,
    clock: clusterClock,
    logger: testDeps().deps.logger,
    namespace: NAMESPACE,
  });
}

async function bindOne(manager: SandboxManager): Promise<{ ownerId: string; threadId: string; runnerId: string }> {
  const ownerId = await seedUser(tdb.auth, { role: 'member' });
  const threadId = crypto.randomUUID();
  const runnerId = await manager.bind({ ownerId, threadId });
  return { ownerId, threadId, runnerId };
}

async function claimOf(runnerId: string): Promise<string | null> {
  const rows = await tdb.auth
    .select({ workspaceClaim: runners.workspaceClaim })
    .from(runners)
    .where(eq(runners.id, runnerId));
  return rows[0]?.workspaceClaim ?? null;
}

function workspaceClaimOf(pod: unknown): unknown {
  const volumes = (pod as { spec: { volumes: { persistentVolumeClaim?: { claimName?: string } }[] } }).spec.volumes;
  return volumes.find((volume) => volume.persistentVolumeClaim !== undefined)?.persistentVolumeClaim?.claimName;
}

async function waitUntil(cond: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await cond()) return;
    if (Date.now() > deadline) throw new Error('condition did not hold in time');
    await Bun.sleep(10);
  }
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  const logger = testDeps().deps.logger;
  broker = startBroker({ db: tdb.auth, clock: systemClock, logger, internalToken: testInternalToken, port: 0 });
  brokerUrl = `http://127.0.0.1:${broker.port}`;
}, TIMEOUT_MS);

afterAll(async () => {
  for (const runner of pods.values()) runner.close();
  await broker.stop();
  await tdb.close();
}, TIMEOUT_MS);

test(
  'refill keeps at most one formatter pod in flight and tops the pool up to the target one format at a time',
  async () => {
    const fake = bootingFakeK8s();
    await refillPoolVolumes(poolOptsFor(fake, 3));
    const first = fake.names('persistentvolumeclaims');
    expect(first).toHaveLength(1);
    expect(first[0]?.startsWith('pool-')).toBe(true);
    expect(fake.names('pods')).toEqual(first);
    expect(fake.find('pods', first[0] ?? '')).toMatchObject({
      spec: { restartPolicy: 'Never', containers: [{ args: ['runner', 'format-workspace'] }] },
    });

    await refillPoolVolumes(poolOptsFor(fake, 3));
    expect(fake.names('persistentvolumeclaims')).toHaveLength(1);

    fake.setPhase('pods', first[0] ?? '', 'Succeeded');
    await refillPoolVolumes(poolOptsFor(fake, 3));
    const second = fake.names('persistentvolumeclaims').filter((name) => !first.includes(name));
    expect(second).toHaveLength(1);
    expect(fake.names('pods')).toEqual(second);

    fake.setPhase('pods', second[0] ?? '', 'Succeeded');
    await refillPoolVolumes(poolOptsFor(fake, 3));
    const third = fake
      .names('persistentvolumeclaims')
      .filter((name) => !first.includes(name) && !second.includes(name));
    expect(third).toHaveLength(1);
    expect(fake.names('pods')).toEqual(third);

    fake.setPhase('pods', third[0] ?? '', 'Succeeded');
    await refillPoolVolumes(poolOptsFor(fake, 3));
    expect(fake.names('pods')).toEqual([]);
    expect(
      await fake.list('persistentvolumeclaims', NAMESPACE, `${POOL_SELECTOR},${POOL_STATE_LABEL}=${POOL_READY}`),
    ).toHaveLength(3);

    await refillPoolVolumes(poolOptsFor(fake, 3));
    expect(fake.names('persistentvolumeclaims')).toHaveLength(3);
    expect(fake.names('pods')).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'claim bursts debounce the refill to 2 s after the last claim while periodic ticks keep running',
  async () => {
    const fake = bootingFakeK8s();
    const timers = createPoolTimers(clusterClock);
    const pool = startPoolVolumeLoop({ ...poolOptsFor(fake, 2), schedule: timers.schedule });
    try {
      await waitUntil(() => fake.names('persistentvolumeclaims').length === 1);
      const firstFormatter = fake.names('pods')[0] ?? '';
      pool.notify();
      timers.advance(700);
      pool.notify();
      timers.advance(700);
      pool.notify();
      fake.setPhase('pods', firstFormatter, 'Succeeded');
      timers.advance(1_599);
      expect(fake.names('persistentvolumeclaims')).toHaveLength(1);
      expect(fake.find('pods', firstFormatter)).toBeDefined();

      timers.advance(402);
      await waitUntil(() => fake.names('persistentvolumeclaims').length === 2);
      expect(
        await fake.list('persistentvolumeclaims', NAMESPACE, `${POOL_SELECTOR},${POOL_STATE_LABEL}=${POOL_READY}`),
      ).toHaveLength(1);

      fake.setPhase('pods', fake.names('pods')[0] ?? '', 'Succeeded');
      timers.advance(6_601);
      await waitUntil(
        async () =>
          (await fake.list('persistentvolumeclaims', NAMESPACE, `${POOL_SELECTOR},${POOL_STATE_LABEL}=${POOL_READY}`))
            .length === 2,
      );
      expect(fake.names('pods')).toEqual([]);
    } finally {
      pool.stop();
    }
  },
  TIMEOUT_MS,
);

test(
  'a failed formatter is cleaned up and its volume is formatted again',
  async () => {
    const fake = bootingFakeK8s();
    await refillPoolVolumes(poolOptsFor(fake, 1));
    const volume = fake.names('persistentvolumeclaims')[0] ?? '';
    fake.setPhase('pods', volume, 'Failed');
    await refillPoolVolumes(poolOptsFor(fake, 1));
    expect(fake.find('pods', volume)).toBeUndefined();
    await refillPoolVolumes(poolOptsFor(fake, 1));
    expect(fake.names('pods')).toEqual([volume]);
    fake.setPhase('pods', volume, 'Succeeded');
    await refillPoolVolumes(poolOptsFor(fake, 1));
    expect(
      await fake.list('persistentvolumeclaims', NAMESPACE, `${POOL_SELECTOR},${POOL_STATE_LABEL}=${POOL_READY}`),
    ).toHaveLength(1);
  },
  TIMEOUT_MS,
);

test(
  'refill skips its pass while another holder has the pool lock',
  async () => {
    const fake = bootingFakeK8s();
    const held = await tryAdvisorySessionLock(tdb.auth, POOL_LOCK_KEY);
    expect(held).not.toBeNull();
    if (held === null) throw new Error('the pool lock was not taken');
    try {
      await refillPoolVolumes(poolOptsFor(fake, 2));
    } finally {
      await held.release();
    }
    expect(fake.names('persistentvolumeclaims')).toEqual([]);
    await refillPoolVolumes(poolOptsFor(fake, 2));
    expect(fake.names('persistentvolumeclaims')).toHaveLength(1);
  },
  TIMEOUT_MS,
);

test(
  'two concurrent binds never share a pool volume and a third bind falls back when the pool is empty',
  async () => {
    const fake = bootingFakeK8s();
    await seedReadyVolumes(fake, ['pool-a', 'pool-b']);
    let notified = 0;
    const manager = managerFor(fake, {
      poolVolumes: true,
      onVolumeClaimed: () => {
        notified += 1;
      },
    });

    const [first, second] = await Promise.all([bindOne(manager), bindOne(manager)]);
    const [firstClaim, secondClaim] = await Promise.all([claimOf(first.runnerId), claimOf(second.runnerId)]);
    expect(new Set([firstClaim, secondClaim])).toEqual(new Set(['pool-a', 'pool-b']));
    expect(notified).toBe(2);

    for (const [runnerId, claim] of [
      [first.runnerId, firstClaim],
      [second.runnerId, secondClaim],
    ] as const) {
      const volume = fake.find('persistentvolumeclaims', claim ?? '');
      expect(volume?.metadata.labels?.[RUNNER_ID_LABEL]).toBe(runnerId);
      expect(volume?.metadata.labels?.['app.kubernetes.io/component']).toBe('sandbox');
      expect(volume?.metadata.labels?.[POOL_STATE_LABEL]).toBeUndefined();
      expect(fake.find('persistentvolumeclaims', sandboxName(runnerId))).toBeUndefined();
      expect(workspaceClaimOf(fake.find('pods', sandboxName(runnerId)))).toBe(claim);
    }

    const third = await bindOne(manager);
    expect(await claimOf(third.runnerId)).toBeNull();
    expect(fake.find('persistentvolumeclaims', sandboxName(third.runnerId))).toBeDefined();
    expect(workspaceClaimOf(fake.find('pods', sandboxName(third.runnerId)))).toBe(sandboxName(third.runnerId));
  },
  TIMEOUT_MS,
);

test(
  'an empty pool falls back to the fresh sandbox volume',
  async () => {
    const fake = bootingFakeK8s();
    const bound = await bindOne(managerFor(fake, { poolVolumes: true }));
    expect(await claimOf(bound.runnerId)).toBeNull();
    expect(fake.find('persistentvolumeclaims', sandboxName(bound.runnerId))).toBeDefined();
  },
  TIMEOUT_MS,
);

test(
  'a 409 on the claim patch moves on to the next ready volume',
  async () => {
    const fake = bootingFakeK8s();
    await seedReadyVolumes(fake, ['pool-one', 'pool-two']);
    const runnerId = crypto.randomUUID();
    let raced = false;
    const racy: K8sClient = {
      ...fake,
      async patch(resource, namespace, name, body) {
        if (!raced && name === 'pool-one') {
          raced = true;
          await fake.patch(resource, namespace, name, {
            metadata: { labels: { 'hector.io/raced-by': 'other-replica' } },
          });
        }
        return fake.patch(resource, namespace, name, body);
      },
    };
    const claimed = await claimPoolVolume(racy, NAMESPACE, runnerId);
    expect(claimed).toBe('pool-two');
    expect(raced).toBe(true);
    expect(fake.find('persistentvolumeclaims', 'pool-one')?.metadata.labels?.[RUNNER_ID_LABEL]).toBeUndefined();
    expect(fake.find('persistentvolumeclaims', 'pool-two')?.metadata.labels?.[RUNNER_ID_LABEL]).toBe(runnerId);
  },
  TIMEOUT_MS,
);

test(
  'a resume mounts the stored claim and deleting the thread deletes the claimed volume',
  async () => {
    const fake = bootingFakeK8s();
    await seedReadyVolumes(fake, ['pool-resume']);
    const manager = managerFor(fake, { poolVolumes: true });
    const bound = await bindOne(manager);
    expect(await claimOf(bound.runnerId)).toBe('pool-resume');

    const reaper = reaperFor(fake);
    clusterClock.advance(SANDBOX_IDLE_MS + 1000);
    expect((await reaper.sweep()).stopped).toContain(bound.runnerId);
    expect(fake.find('persistentvolumeclaims', 'pool-resume')).toBeDefined();

    await manager.ensureRunning(bound.runnerId);
    const pod = fake.find('pods', sandboxName(bound.runnerId));
    expect(workspaceClaimOf(pod)).toBe('pool-resume');
    expect(
      fake.calls.filter((call) => call === `create persistentvolumeclaims ${sandboxName(bound.runnerId)}`),
    ).toHaveLength(0);

    await manager.destroyForThread({ ownerId: bound.ownerId, threadId: bound.threadId });
    expect(fake.find('persistentvolumeclaims', 'pool-resume')).toBeUndefined();
    expect(fake.find('pods', sandboxName(bound.runnerId))).toBeUndefined();
  },
  TIMEOUT_MS,
);

test(
  'the reaper keeps unclaimed pool volumes, reclaims claimed ones of dead runners and cleans old and failed formatters',
  async () => {
    const fake = bootingFakeK8s();
    await seedReadyVolumes(fake, ['pool-keep']);
    await fake.create(
      'persistentvolumeclaims',
      NAMESPACE,
      poolVolumePvc({ namespace: NAMESPACE, storageClass: undefined }, 'pool-old'),
    );
    await fake.create('pods', NAMESPACE, formatterPod({ namespace: NAMESPACE, image: IMAGE }, 'pool-old'));
    await fake.create(
      'persistentvolumeclaims',
      NAMESPACE,
      poolVolumePvc({ namespace: NAMESPACE, storageClass: undefined }, 'pool-failed'),
    );
    await fake.create('pods', NAMESPACE, formatterPod({ namespace: NAMESPACE, image: IMAGE }, 'pool-failed'));
    fake.setPhase('pods', 'pool-failed', 'Failed');

    const deadOwnerId = await seedUser(tdb.auth, { role: 'member' });
    const deadThreadId = crypto.randomUUID();
    const deadRunnerId = await createSandboxRunner(tdb.auth, {
      ownerId: deadOwnerId,
      threadId: deadThreadId,
      token: 'pool-itest-token',
      now: systemClock.now(),
    });
    await tdb.auth.delete(runners).where(eq(runners.id, deadRunnerId));
    await fake.create('persistentvolumeclaims', NAMESPACE, {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      metadata: {
        name: 'pool-claimed',
        labels: { 'app.kubernetes.io/part-of': 'hector', [RUNNER_ID_LABEL]: deadRunnerId },
      },
    });

    const reaper = reaperFor(fake);
    clusterClock.advance(FORMATTER_MAX_AGE_MS + 1000);
    const swept = await reaper.sweep();

    expect(swept.orphaned).toContain(deadRunnerId);
    expect(fake.find('persistentvolumeclaims', 'pool-keep')).toBeDefined();
    expect(fake.find('persistentvolumeclaims', 'pool-claimed')).toBeUndefined();
    expect(fake.find('pods', 'pool-old')).toBeUndefined();
    expect(fake.find('pods', 'pool-failed')).toBeUndefined();
    expect(fake.find('persistentvolumeclaims', 'pool-old')).toBeDefined();
  },
  TIMEOUT_MS,
);
