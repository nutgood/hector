import { afterAll, beforeAll, expect, test } from 'bun:test';
import { FakeClock, type Logger, systemClock } from '@hector/core';
import { eq, isNull, runners, tryAdvisorySessionLock, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { K8sObject, K8sResource } from '../k8s/client';
import { createFakeK8s, type FakeK8s, type FakeK8sHooks } from '../k8s/fake-client';
import { createPoolTimers, testDeps, testInternalToken } from '../test-helpers';
import { seedUser } from '../test-seed';
import { type RunningBroker, startBroker } from './broker';
import { createBrokerClient } from './broker-client';
import { POOL_POD_LOCK_KEY, type PodPoolOptions, refillPoolPods, startPoolPodLoop } from './pod-pool';
import { createSandboxReaper, type SandboxReaper } from './reaper';
import {
  createSandboxManager,
  POOL_LABEL,
  POOL_POD,
  POOL_POD_ONLINE_TIMEOUT_MS,
  POOL_POD_SELECTOR,
  POOL_READY,
  POOL_STATE_LABEL,
  RUNNER_ID_LABEL,
  type SandboxManager,
  sandboxName,
} from './sandbox';
import { connectTestRunner, type TestRunner } from './test-runner';

const TIMEOUT_MS = 60_000;
const NAMESPACE = 'hector-sandbox';
const IMAGE = 'hector-sandbox:test';
const RUNTIME_CLASS = 'gvisor';

let tdb: TestDatabase;
let broker: RunningBroker;
let brokerUrl: string;
const clusterClock = new FakeClock();
const pods = new Map<string, TestRunner>();

function runnerConfigOf(secret: unknown): { server: string; runnerId: string; token: string } | undefined {
  const data = (secret as { stringData?: Record<string, string> } | undefined)?.stringData?.['runner.json'];
  return data === undefined ? undefined : (JSON.parse(data) as { server: string; runnerId: string; token: string });
}

function bootRunner(fake: FakeK8s, runnerId: string): void {
  const config = runnerConfigOf(fake.find('secrets', sandboxName(runnerId)));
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
}

function bootingFakeK8s(opts: { boot?: boolean } = {}): FakeK8s {
  let fake: FakeK8s;
  const hooks: FakeK8sHooks = {
    onCreate: (resource: K8sResource, object: K8sObject) => {
      if (resource !== 'pods' || opts.boot === false) return;
      const runnerId = object.metadata.labels?.[RUNNER_ID_LABEL];
      if (runnerId !== undefined) bootRunner(fake, runnerId);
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

function poolOptsFor(fake: FakeK8s, target: number, image = IMAGE): PodPoolOptions {
  return {
    db: tdb.auth,
    k8s: fake,
    broker: createBrokerClient({ url: brokerUrl, token: testInternalToken }),
    clock: clusterClock,
    logger: testDeps().deps.logger,
    namespace: NAMESPACE,
    image,
    storageClass: undefined,
    serverUrl: brokerUrl,
    runtimeClassName: RUNTIME_CLASS,
    target,
  };
}

function managerFor(
  fake: FakeK8s,
  opts: { poolPods?: boolean; onPoolClaimed?: () => void; logger?: Logger } = {},
): SandboxManager {
  return createSandboxManager({
    db: tdb.auth,
    k8s: fake,
    broker: createBrokerClient({ url: brokerUrl, token: testInternalToken }),
    clock: systemClock,
    logger: opts.logger ?? testDeps().deps.logger,
    namespace: NAMESPACE,
    image: IMAGE,
    storageClass: undefined,
    serverUrl: brokerUrl,
    runtimeClassName: RUNTIME_CLASS,
    pollMs: 20,
    connectTimeoutMs: 5000,
    ...opts,
  });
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

async function seedReadyVolume(fake: FakeK8s, name: string): Promise<void> {
  await fake.create('persistentvolumeclaims', NAMESPACE, {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    metadata: {
      name,
      labels: { 'app.kubernetes.io/part-of': 'hector', [POOL_LABEL]: 'volume', [POOL_STATE_LABEL]: POOL_READY },
    },
  });
}

async function bindOne(manager: SandboxManager): Promise<{ ownerId: string; threadId: string; runnerId: string }> {
  const ownerId = await seedUser(tdb.auth, { role: 'member' });
  const threadId = crypto.randomUUID();
  const runnerId = await manager.bind({ ownerId, threadId });
  return { ownerId, threadId, runnerId };
}

async function runnerRow(id: string) {
  const rows = await tdb.auth
    .select({
      ownerId: runners.ownerId,
      threadId: runners.threadId,
      pooledAt: runners.pooledAt,
      workspaceClaim: runners.workspaceClaim,
    })
    .from(runners)
    .where(eq(runners.id, id));
  return rows[0];
}

async function waitOnline(...runnerIds: string[]): Promise<void> {
  const client = createBrokerClient({ url: brokerUrl, token: testInternalToken });
  const deadline = Date.now() + 10_000;
  for (;;) {
    const online = await client.online();
    if (runnerIds.every((id) => online.has(id))) return;
    if (Date.now() > deadline) throw new Error('pool runners did not come online');
    await Bun.sleep(25);
  }
}

async function waitPoolPods(fake: FakeK8s, count: number): Promise<K8sObject[]> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const list = await fake.list('pods', NAMESPACE, POOL_POD_SELECTOR);
    if (list.length === count) return list;
    if (Date.now() > deadline) throw new Error(`expected ${count} pool pods, found ${list.length}`);
    await Bun.sleep(25);
  }
}

function podRunnerId(pod: K8sObject | undefined): string {
  return pod?.metadata.labels?.[RUNNER_ID_LABEL] ?? '';
}

function unclaimedRows(): Promise<{ id: string }[]> {
  return tdb.auth.select({ id: runners.id }).from(runners).where(isNull(runners.ownerId));
}

function logRecords(lines: string[]): Record<string, unknown>[] {
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function drainPoolState(): Promise<void> {
  for (const [runnerId, runner] of pods) {
    runner.close();
    pods.delete(runnerId);
  }
  await tdb.auth.delete(runners).where(isNull(runners.ownerId));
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
  'refill tops the pod pool up to the target with runtime-class pods on pool volumes',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    await seedReadyVolume(fake, 'pool-warm-a');
    await seedReadyVolume(fake, 'pool-warm-b');
    await refillPoolPods(poolOptsFor(fake, 2));
    await refillPoolPods(poolOptsFor(fake, 2));
    const poolPods = await waitPoolPods(fake, 2);
    const ids = poolPods.map(podRunnerId);
    expect(ids.every((id) => id !== '')).toBe(true);
    await waitOnline(...ids);
    expect(poolPods.every((pod) => pod.metadata.labels?.[POOL_LABEL] === POOL_POD)).toBe(true);
    expect(
      poolPods.every((pod) => (pod.spec as { runtimeClassName?: string }).runtimeClassName === RUNTIME_CLASS),
    ).toBe(true);
    expect(
      poolPods
        .map((pod) => (pod.spec as { volumes: { persistentVolumeClaim?: { claimName?: string } }[] }).volumes)
        .map((volumes) => volumes[0]?.persistentVolumeClaim?.claimName)
        .sort(),
    ).toEqual(['pool-warm-a', 'pool-warm-b']);
    for (const id of ids) {
      const row = await runnerRow(id);
      expect(row?.ownerId).toBeNull();
      expect(row?.threadId).toBeNull();
      expect(row?.pooledAt).not.toBeNull();
      expect(['pool-warm-a', 'pool-warm-b']).toContain(row?.workspaceClaim ?? '');
      expect(fake.find('secrets', sandboxName(id))?.metadata.labels?.[POOL_LABEL]).toBe(POOL_POD);
    }

    await refillPoolPods(poolOptsFor(fake, 2));
    expect(await fake.list('pods', NAMESPACE, POOL_POD_SELECTOR)).toHaveLength(2);
    expect(await unclaimedRows()).toHaveLength(2);
  },
  TIMEOUT_MS,
);

test(
  'refill tops up after a pod is lost and skips its pass while another holder has the pool lock',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    await refillPoolPods(poolOptsFor(fake, 2));
    await refillPoolPods(poolOptsFor(fake, 2));
    const poolPods = await waitPoolPods(fake, 2);
    await tdb.auth.delete(runners).where(eq(runners.id, podRunnerId(poolPods[0])));
    await fake.delete('pods', NAMESPACE, poolPods[0]?.metadata.name ?? '');
    await refillPoolPods(poolOptsFor(fake, 2));
    expect(await fake.list('pods', NAMESPACE, POOL_POD_SELECTOR)).toHaveLength(2);

    const held = await tryAdvisorySessionLock(tdb.auth, POOL_POD_LOCK_KEY);
    expect(held).not.toBeNull();
    if (held === null) throw new Error('the pod pool lock was not taken');
    try {
      await fake.delete('pods', NAMESPACE, poolPods[1]?.metadata.name ?? '');
      await refillPoolPods(poolOptsFor(fake, 2));
      expect(await fake.list('pods', NAMESPACE, POOL_POD_SELECTOR)).toHaveLength(1);
    } finally {
      await held.release();
    }
    await refillPoolPods(poolOptsFor(fake, 2));
    expect(await fake.list('pods', NAMESPACE, POOL_POD_SELECTOR)).toHaveLength(2);
  },
  TIMEOUT_MS,
);

test(
  'a refill pass starts at most one pool pod and later passes top the pool up',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    await refillPoolPods(poolOptsFor(fake, 2));
    expect(await fake.list('pods', NAMESPACE, POOL_POD_SELECTOR)).toHaveLength(1);
    await refillPoolPods(poolOptsFor(fake, 2));
    const poolPods = await waitPoolPods(fake, 2);
    expect(new Set(poolPods.map(podRunnerId)).size).toBe(2);
  },
  TIMEOUT_MS,
);

test(
  'claim notifies debounce the pod refill to 2 s after the last claim',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    const timers = createPoolTimers(clusterClock);
    const pool = startPoolPodLoop({ ...poolOptsFor(fake, 1), schedule: timers.schedule });
    try {
      const podName = (await waitPoolPods(fake, 1))[0]?.metadata.name ?? '';
      await fake.delete('pods', NAMESPACE, podName);
      pool.notify();
      timers.advance(1_500);
      pool.notify();
      timers.advance(1_999);
      expect(await fake.list('pods', NAMESPACE, POOL_POD_SELECTOR)).toHaveLength(0);
      timers.advance(2);
      await waitPoolPods(fake, 1);
    } finally {
      pool.stop();
    }
  },
  TIMEOUT_MS,
);

test(
  'concurrent binds claim distinct pool runners, each bound to exactly one owner and thread',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    await refillPoolPods(poolOptsFor(fake, 2));
    await refillPoolPods(poolOptsFor(fake, 2));
    const poolPods = await waitPoolPods(fake, 2);
    const ids = poolPods.map(podRunnerId);
    await waitOnline(...ids);
    let notified = 0;
    const manager = managerFor(fake, {
      poolPods: true,
      onPoolClaimed: () => {
        notified += 1;
      },
    });

    const [first, second] = await Promise.all([bindOne(manager), bindOne(manager)]);
    expect(new Set([first.runnerId, second.runnerId])).toEqual(new Set(ids));
    expect(notified).toBe(2);

    for (const bound of [first, second]) {
      const row = await runnerRow(bound.runnerId);
      expect(row).toMatchObject({ ownerId: bound.ownerId, threadId: bound.threadId });
      expect(row?.pooledAt).toBeNull();
      for (const resource of ['pods', 'secrets', 'persistentvolumeclaims'] as const) {
        expect(fake.find(resource, sandboxName(bound.runnerId))?.metadata.labels?.[POOL_LABEL]).toBeUndefined();
      }
    }

    const third = await bindOne(manager);
    expect(ids).not.toContain(third.runnerId);
    expect(fake.find('pods', sandboxName(third.runnerId))).toBeDefined();
  },
  TIMEOUT_MS,
);

test(
  'two concurrent binds with one booting pool pod adopt it or fall back to the cold path',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s({ boot: false });
    await refillPoolPods(poolOptsFor(fake, 1));
    const bootingId = podRunnerId((await waitPoolPods(fake, 1))[0]);
    let notified = 0;
    const manager = managerFor(fake, {
      poolPods: true,
      onPoolClaimed: () => {
        notified += 1;
      },
    });

    const [first, second] = await Promise.all([bindOne(manager), bindOne(manager)]);
    const adopted = [first, second].find((bound) => bound.runnerId === bootingId);
    const cold = [first, second].find((bound) => bound.runnerId !== bootingId);
    if (adopted === undefined || cold === undefined) throw new Error('expected one adopted and one cold bind');
    expect(notified).toBe(1);

    const adoptedRow = await runnerRow(bootingId);
    expect(adoptedRow).toMatchObject({ ownerId: adopted.ownerId, threadId: adopted.threadId });
    expect(adoptedRow?.pooledAt).toBeNull();
    for (const resource of ['pods', 'secrets', 'persistentvolumeclaims'] as const) {
      expect(fake.find(resource, sandboxName(bootingId))?.metadata.labels?.[POOL_LABEL]).toBeUndefined();
    }
    expect(fake.calls.filter((call) => call === `create pods ${sandboxName(bootingId)}`)).toHaveLength(1);
    expect(fake.find('pods', sandboxName(cold.runnerId))).toBeDefined();
  },
  TIMEOUT_MS,
);

test(
  'an adopted runner comes online without a new pod and logs sandbox ready with path adopted',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s({ boot: false });
    await refillPoolPods(poolOptsFor(fake, 1));
    const bootingId = podRunnerId((await waitPoolPods(fake, 1))[0]);
    const ctx = testDeps();
    const manager = managerFor(fake, { poolPods: true, logger: ctx.deps.logger });

    const bound = await bindOne(manager);
    expect(bound.runnerId).toBe(bootingId);
    bootRunner(fake, bootingId);
    await waitOnline(bootingId);
    await manager.ensureRunning(bootingId);
    expect(fake.calls.filter((call) => call === `create pods ${sandboxName(bootingId)}`)).toHaveLength(1);
    const ready = logRecords(ctx.logs).filter((entry) => entry.msg === 'sandbox ready');
    expect(ready).toEqual([expect.objectContaining({ runnerId: bootingId, path: 'adopted', ms: expect.any(Number) })]);
  },
  TIMEOUT_MS,
);

test(
  'a bind falls back to the cold path when the claimed pool runner has no live pod',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s({ boot: false });
    await refillPoolPods(poolOptsFor(fake, 1));
    const poolPod = (await waitPoolPods(fake, 1))[0];
    const goneId = podRunnerId(poolPod);
    await fake.delete('pods', NAMESPACE, poolPod?.metadata.name ?? '');

    const manager = managerFor(fake, { poolPods: true });
    const bound = await bindOne(manager);
    expect(bound.runnerId).not.toBe(goneId);
    expect(await runnerRow(goneId)).toBeUndefined();
    expect(fake.find('secrets', sandboxName(goneId))).toBeUndefined();
    expect(fake.find('pods', sandboxName(bound.runnerId))).toBeDefined();
  },
  TIMEOUT_MS,
);

test(
  'a claimed runner is already online and ensureRunning never recreates its pod',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    await refillPoolPods(poolOptsFor(fake, 1));
    const poolPods = await waitPoolPods(fake, 1);
    const poolId = podRunnerId(poolPods[0]);
    await waitOnline(poolId);
    const manager = managerFor(fake, { poolPods: true });

    const bound = await bindOne(manager);
    expect(bound.runnerId).toBe(poolId);
    const startedAt = performance.now();
    await manager.ensureRunning(bound.runnerId);
    expect(performance.now() - startedAt).toBeLessThan(500);
    expect(fake.calls.filter((call) => call === `create pods ${sandboxName(bound.runnerId)}`)).toHaveLength(1);

    await manager.destroyForThread({ ownerId: bound.ownerId, threadId: bound.threadId });
    expect(fake.find('pods', sandboxName(bound.runnerId))).toBeUndefined();
    expect(fake.find('secrets', sandboxName(bound.runnerId))).toBeUndefined();
  },
  TIMEOUT_MS,
);

test(
  'RLS hides pool runners from members and admins',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    await refillPoolPods(poolOptsFor(fake, 1));
    const poolPods = await waitPoolPods(fake, 1);
    const poolId = podRunnerId(poolPods[0]);
    const member = await seedUser(tdb.auth, { role: 'member' });
    const admin = await seedUser(tdb.auth, { role: 'admin' });
    for (const ctx of [
      { userId: member, role: 'member' as const },
      { userId: admin, role: 'admin' as const },
    ]) {
      const targeted = await withUser(tdb.app, ctx, (tx) =>
        tx.select({ id: runners.id }).from(runners).where(eq(runners.id, poolId)),
      );
      expect(targeted).toEqual([]);
      const all = await withUser(tdb.app, ctx, (tx) => tx.select({ id: runners.id }).from(runners));
      expect(all.map((row) => row.id)).not.toContain(poolId);
    }
  },
  TIMEOUT_MS,
);

test(
  'recycling replaces a stale-image pool pod and deletes its runner row and resources',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    await refillPoolPods(poolOptsFor(fake, 1));
    const poolPods = await waitPoolPods(fake, 1);
    const staleId = podRunnerId(poolPods[0]);
    const staleName = poolPods[0]?.metadata.name ?? '';
    const staleVolume = (
      poolPods[0]?.spec as { volumes?: { persistentVolumeClaim?: { claimName?: string } }[] } | undefined
    )?.volumes?.[0]?.persistentVolumeClaim?.claimName;

    await refillPoolPods(poolOptsFor(fake, 1, 'hector-sandbox:newer'));
    const replacement = await waitPoolPods(fake, 1);
    expect(replacement[0]?.metadata.name).not.toBe(staleName);
    const replacementImage = (replacement[0]?.spec as { containers?: { image?: string }[] } | undefined)
      ?.containers?.[0]?.image;
    expect(replacementImage).toBe('hector-sandbox:newer');
    expect(fake.find('pods', staleName)).toBeUndefined();
    expect(fake.find('secrets', sandboxName(staleId))).toBeUndefined();
    if (staleVolume !== undefined) expect(fake.find('persistentvolumeclaims', staleVolume)).toBeUndefined();
    expect((await unclaimedRows()).map((row) => row.id)).not.toContain(staleId);
  },
  TIMEOUT_MS,
);

test(
  'a pool pod that never comes online within the timeout is replaced',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s({ boot: false });
    await refillPoolPods(poolOptsFor(fake, 1));
    const poolPods = await waitPoolPods(fake, 1);
    const deadId = podRunnerId(poolPods[0]);

    await refillPoolPods(poolOptsFor(fake, 1));
    expect(await fake.list('pods', NAMESPACE, POOL_POD_SELECTOR)).toHaveLength(1);

    clusterClock.advance(POOL_POD_ONLINE_TIMEOUT_MS + 1000);
    await refillPoolPods(poolOptsFor(fake, 1));
    const replacements = await waitPoolPods(fake, 1);
    expect(replacements[0]?.metadata.name).not.toBe(poolPods[0]?.metadata.name);
    expect((await unclaimedRows()).map((row) => row.id)).not.toContain(deadId);
  },
  TIMEOUT_MS,
);

test(
  'the reaper skips unclaimed pool pods, their secrets, runners and volumes',
  async () => {
    await drainPoolState();
    const fake = bootingFakeK8s();
    await seedReadyVolume(fake, 'pool-reaper-volume');
    await refillPoolPods(poolOptsFor(fake, 1));
    const poolPods = await waitPoolPods(fake, 1);
    const poolId = podRunnerId(poolPods[0]);
    await waitOnline(poolId);

    const reaper = reaperFor(fake);
    clusterClock.advance(60 * 60 * 1000);
    const swept = await reaper.sweep();
    expect(swept.orphaned).not.toContain(poolId);
    expect(swept.stopped).not.toContain(poolId);
    expect(fake.find('pods', sandboxName(poolId))).toBeDefined();
    expect(fake.find('secrets', sandboxName(poolId))).toBeDefined();
    expect(fake.find('persistentvolumeclaims', 'pool-reaper-volume')).toBeDefined();
    const row = await runnerRow(poolId);
    expect(row?.ownerId).toBeNull();
  },
  TIMEOUT_MS,
);
