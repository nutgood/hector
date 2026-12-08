import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createLogger, FakeClock } from '@hector/core';
import { and, egressTokens, eq, integrations, isNull, withUser } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import type { IntegrationManifest } from '@hector/protocol';
import { createFakeK8s, type FakeK8s } from '../k8s/fake-client';
import { seedUser } from '../test-seed';
import type { BrokerClient } from './broker-client';
import { createIntegrationPods, INTEGRATION_POD_MAX_AGE_MS, type IntegrationLaunch } from './integration-pods';
import { RUNNER_ID_LABEL } from './sandbox';

const NAMESPACE = 'hector-sandbox';
const HOUR_MS = 60 * 60 * 1000;

const manifest: IntegrationManifest = {
  name: 'notes',
  version: '1.0.0',
  description: 'Notes',
  author: 'user',
  tools: [{ name: 'read', tier: 1, description: 'Read' }],
  allowedHosts: ['api.example.com'],
  secrets: [],
  runtime: { command: 'bun', entry: 'server.ts' },
  runsOn: 'sandbox',
};

let tdb: TestDatabase;

beforeAll(async () => {
  tdb = await createTestDatabase();
});

afterAll(async () => {
  await tdb.close();
});

function podBroker(k8s: FakeK8s): BrokerClient {
  return {
    rpc: () => Promise.reject(new Error('not used')),
    online: async () => {
      const pods = await k8s.list('pods', NAMESPACE, RUNNER_ID_LABEL);
      return new Set(pods.map((pod) => pod.metadata.labels?.[RUNNER_ID_LABEL] ?? ''));
    },
    waitForOnline: async () => false,
  };
}

async function activeTokens(userId: string): Promise<string[]> {
  const rows = await tdb.auth
    .select({ id: egressTokens.id })
    .from(egressTokens)
    .where(and(eq(egressTokens.userId, userId), isNull(egressTokens.revokedAt)));
  return rows.map((row) => row.id);
}

test('a busy integration pod is replaced with a fresh egress token before its token expires', async () => {
  const clock = new FakeClock();
  const k8s = createFakeK8s(clock);
  const userId = await seedUser(tdb.auth, { role: 'member' });
  const [integration] = await withUser(tdb.app, { userId, role: 'member' }, (tx) =>
    tx
      .insert(integrations)
      .values({ ownerId: userId, name: 'notes', createdAt: clock.now() })
      .returning({ id: integrations.id }),
  );
  if (integration === undefined) throw new Error('integration insert failed');
  const pods = createIntegrationPods({
    db: tdb.auth,
    k8s,
    broker: podBroker(k8s),
    clock,
    logger: createLogger({ logLevel: 'error', logFormat: 'json' }, { write: () => undefined }),
    namespace: NAMESPACE,
    image: 'hector-sandbox:test',
    serverUrl: 'http://broker:8081',
    egressUrl: 'http://egress:8090',
    pollMs: 1,
    connectTimeoutMs: 1000,
  });
  const launch: IntegrationLaunch = {
    userId,
    integrationId: integration.id,
    name: 'notes',
    versionId: crypto.randomUUID(),
    manifest,
    files: { 'server.ts': 'x' },
  };
  const podCreates = () => k8s.calls.filter((call) => call.startsWith('create pods')).length;

  await pods.ensure(launch);
  const firstTokens = await activeTokens(userId);
  expect(podCreates()).toBe(1);
  expect(firstTokens).toHaveLength(1);

  clock.advance(INTEGRATION_POD_MAX_AGE_MS - HOUR_MS);
  await pods.ensure(launch);
  expect(podCreates()).toBe(1);
  expect(await activeTokens(userId)).toEqual(firstTokens);

  clock.advance(HOUR_MS);
  await pods.ensure(launch);
  expect(podCreates()).toBe(2);
  const renewed = await activeTokens(userId);
  expect(renewed).toHaveLength(1);
  expect(renewed).not.toEqual(firstTokens);
});
