import { expect, test } from 'bun:test';
import { FakeClock } from '@hector/core';
import { K8sError } from './client';
import { createFakeK8s } from './fake-client';

const clock = new FakeClock();

function pvc(name: string, labels: Record<string, string>) {
  return { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name, labels } };
}

test('patch merges labels, removes null values and bumps the resource version', async () => {
  const k8s = createFakeK8s(clock);
  const created = await k8s.create('persistentvolumeclaims', 'ns', pvc('pool-1', { a: '1', b: '2' }));
  const version = created.metadata.resourceVersion;
  expect(version).toBeDefined();
  const patched = await k8s.patch('persistentvolumeclaims', 'ns', 'pool-1', {
    metadata: { resourceVersion: version, labels: { b: null, c: '3' } },
  });
  expect(patched.metadata.labels).toEqual({ a: '1', c: '3' });
  expect(patched.metadata.resourceVersion).not.toBe(version);
  expect(k8s.find('persistentvolumeclaims', 'pool-1')?.metadata.labels).toEqual({ a: '1', c: '3' });
});

test('a patch with a stale resource version conflicts and changes nothing', async () => {
  const k8s = createFakeK8s(clock);
  const first = await k8s.create('persistentvolumeclaims', 'ns', pvc('pool-1', { a: '1' }));
  await k8s.patch('persistentvolumeclaims', 'ns', 'pool-1', { metadata: { labels: { a: '2' } } });
  const err = await k8s
    .patch('persistentvolumeclaims', 'ns', 'pool-1', {
      metadata: { resourceVersion: first.metadata.resourceVersion, labels: { a: '3' } },
    })
    .catch((caught: unknown) => caught);
  expect(err).toBeInstanceOf(K8sError);
  expect(err).toMatchObject({ status: 409, reason: 'Conflict' });
  expect(k8s.find('persistentvolumeclaims', 'pool-1')?.metadata.labels).toEqual({ a: '2' });
});

test('patching a missing object answers 404', async () => {
  const k8s = createFakeK8s(clock);
  const err = await k8s
    .patch('persistentvolumeclaims', 'ns', 'gone', { metadata: { labels: { a: '1' } } })
    .catch((caught: unknown) => caught);
  expect(err).toBeInstanceOf(K8sError);
  expect(err).toMatchObject({ status: 404, reason: 'NotFound' });
});
