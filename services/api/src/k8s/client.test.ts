import { afterAll, expect, test } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInClusterK8sClient, K8sError } from './client';

const seen: { method: string; path: string; auth: string | null; contentType: string | null; body: string }[] = [];
const pod = { metadata: { name: 'sandbox-1', namespace: 'ns', labels: { a: 'b' } }, status: { phase: 'Running' } };

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    seen.push({
      method: req.method,
      path: url.pathname + url.search,
      auth: req.headers.get('authorization'),
      contentType: req.headers.get('content-type'),
      body: await req.text(),
    });
    if (url.pathname.endsWith('/missing')) return Response.json({ reason: 'NotFound' }, { status: 404 });
    if (url.pathname.endsWith('/forbidden'))
      return Response.json({ reason: 'Forbidden', message: 'no' }, { status: 403 });
    if (url.pathname.endsWith('/conflict'))
      return Response.json({ reason: 'Conflict', message: 'the object has been modified' }, { status: 409 });
    if (req.method === 'GET' && url.pathname === '/api/v1/namespaces/ns/pods') return Response.json({ items: [pod] });
    return Response.json(pod, { status: req.method === 'POST' ? 201 : 200 });
  },
});

afterAll(() => server.stop(true));

async function client() {
  const dir = await mkdtemp(join(tmpdir(), 'hector-k8s-'));
  await writeFile(join(dir, 'token'), 'sa-token\n');
  await writeFile(join(dir, 'ca.crt'), 'unused');
  return createInClusterK8sClient({ serviceAccountDir: dir, server: `http://127.0.0.1:${server.port}` });
}

test('the client calls the core v1 api with the service account token', async () => {
  const k8s = await client();
  expect(await k8s.create('pods', 'ns', pod)).toMatchObject({ metadata: { name: 'sandbox-1' } });
  expect(await k8s.get('secrets', 'ns', 'sandbox-1')).toMatchObject({ metadata: { name: 'sandbox-1' } });
  expect(await k8s.list('pods', 'ns', 'a=b,c')).toHaveLength(1);
  expect(await k8s.delete('persistentvolumeclaims', 'ns', 'sandbox-1')).toBe(true);
  expect(seen.map(({ method, path }) => `${method} ${path}`)).toEqual([
    'POST /api/v1/namespaces/ns/pods',
    'GET /api/v1/namespaces/ns/secrets/sandbox-1',
    'GET /api/v1/namespaces/ns/pods?labelSelector=a%3Db%2Cc',
    'DELETE /api/v1/namespaces/ns/persistentvolumeclaims/sandbox-1',
  ]);
  expect(seen.every((call) => call.auth === 'Bearer sa-token')).toBe(true);
  expect(JSON.parse(seen[0]?.body ?? '')).toEqual(pod);
});

test('missing objects read as null or false, other failures throw K8sError', async () => {
  const k8s = await client();
  expect(await k8s.get('pods', 'ns', 'missing')).toBeNull();
  expect(await k8s.delete('pods', 'ns', 'missing')).toBe(false);
  const error = await k8s.get('pods', 'ns', 'forbidden').catch((err: unknown) => err);
  expect(error).toBeInstanceOf(K8sError);
  expect(error).toMatchObject({ status: 403, reason: 'Forbidden' });
});

test('a label patch is a merge patch and a resource version conflict surfaces as 409', async () => {
  const k8s = await client();
  const body = { metadata: { resourceVersion: '7', labels: { a: null, b: 'c' } } };
  expect(await k8s.patch('persistentvolumeclaims', 'ns', 'pool-1', body)).toMatchObject({
    metadata: { name: 'sandbox-1' },
  });
  const call = seen.at(-1);
  expect(call).toMatchObject({
    method: 'PATCH',
    path: '/api/v1/namespaces/ns/persistentvolumeclaims/pool-1',
    contentType: 'application/merge-patch+json',
  });
  expect(JSON.parse(call?.body ?? '')).toEqual(body);
  const error = await k8s.patch('persistentvolumeclaims', 'ns', 'conflict', body).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(K8sError);
  expect(error).toMatchObject({ status: 409, reason: 'Conflict' });
});
