import { expect, test } from 'bun:test';
import type {
  IntegrationDiff,
  IntegrationInstallPayload,
  IntegrationListItem,
  IntegrationVersion,
} from '@hector/protocol';
import type { Api, FetchLike } from './api';
import { ApiError, createApi } from './api';
import {
  installIntegration,
  installRequestOf,
  integrationDiff,
  listIntegrations,
  listIntegrationVersions,
  uninstallIntegration,
  updateIntegration,
} from './integrations-api';

const integrationId = '6b1e9f2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b';
const versionId = '7c2f0a3b-4d5e-4f60-9b7c-8d9e0f1a2b3c';
const olderId = '8d3a1b4c-5e6f-4a71-8c8d-9e0f1a2b3c4d';
const stamp = '2026-12-07T10:00:00.000Z';

const permissions = {
  tools: [{ name: 'list_events', tier: 1 }],
  allowedHosts: ['caldav.fastmail.com'],
  secrets: [{ name: 'fastmail-caldav', kind: 'password' as const }],
};

const release = {
  version: '0.2.0',
  description: 'Reads your Fastmail calendar over CalDAV.',
  toolCount: 1,
  hosts: ['caldav.fastmail.com'],
  tools: [{ name: 'list_events', tier: 1, description: 'List events between two dates.' }],
  secrets: [{ name: 'fastmail-caldav', kind: 'password' as const, purpose: 'Fastmail app password' }],
};

const item: IntegrationListItem = {
  name: 'fastmail-calendar',
  source: 'own',
  author: 'agent',
  ownerId: integrationId,
  ownerName: 'Leca',
  published: false,
  latest: { versionId, ...release },
  installed: { versionId, ...release, enabled: true },
};

function version(id: string, value: string): IntegrationVersion {
  return { id, version: value, createdBy: 'agent', createdAt: stamp, summary: '', permissions };
}

type RecordedCall = { url: string; method: string; body: unknown };

function json(status: number, payload: unknown): Response {
  return new Response(payload === undefined ? null : JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fakeClient(status: number, payload?: unknown): { client: Api; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({
      url: input,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    return json(status, payload);
  };
  const client = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
    fetchImpl,
  });
  return { client, calls };
}

test('listIntegrations returns the parsed items', async () => {
  const { client, calls } = fakeClient(200, { items: [item] });
  expect(await listIntegrations(client)).toEqual([item]);
  expect(calls).toEqual([{ url: 'http://api.test/api/v1/integrations', method: 'GET', body: null }]);
});

test('listIntegrations rejects a response that breaks the contract', async () => {
  const { client } = fakeClient(200, { items: [{ ...item, source: 'store' }] });
  await expect(listIntegrations(client)).rejects.toBeInstanceOf(ApiError);
});

test('listIntegrationVersions sorts newest first by semver', async () => {
  const { client, calls } = fakeClient(200, {
    items: [version(olderId, '0.9.0'), version(versionId, '0.10.0'), version(integrationId, '0.10.0-rc.1')],
  });
  const versions = await listIntegrationVersions(client, 'fastmail-calendar');
  expect(versions.map((entry) => entry.version)).toEqual(['0.10.0', '0.10.0-rc.1', '0.9.0']);
  expect(calls[0]?.url).toBe('http://api.test/api/v1/integrations/fastmail-calendar/versions');
});

test('integrationDiff targets the version and passes from only when given', async () => {
  const diff: IntegrationDiff = {
    fromVersionId: olderId,
    toVersionId: versionId,
    files: [{ path: 'server.ts', status: 'changed', lines: [{ op: 'add', text: 'x' }] }],
  };
  const { client, calls } = fakeClient(200, diff);
  expect(await integrationDiff(client, 'fastmail-calendar', versionId, olderId)).toEqual(diff);
  await integrationDiff(client, 'fastmail-calendar', versionId);
  expect(calls.map((call) => call.url)).toEqual([
    `http://api.test/api/v1/integrations/fastmail-calendar/versions/${versionId}/diff?from=${olderId}`,
    `http://api.test/api/v1/integrations/fastmail-calendar/versions/${versionId}/diff`,
  ]);
});

test('installIntegration posts the version and returns the integration', async () => {
  const { client, calls } = fakeClient(200, { integration: item });
  expect(await installIntegration(client, 'fastmail-calendar', versionId)).toEqual(item);
  await installIntegration(client, 'echo-http');
  expect(calls).toEqual([
    {
      url: 'http://api.test/api/v1/integrations/fastmail-calendar/install',
      method: 'POST',
      body: { versionId },
    },
    { url: 'http://api.test/api/v1/integrations/echo-http/install', method: 'POST', body: {} },
  ]);
});

test('updateIntegration patches the change', async () => {
  const { client, calls } = fakeClient(200, { integration: { ...item, published: true } });
  expect((await updateIntegration(client, 'fastmail-calendar', { published: true })).published).toBe(true);
  expect(calls).toEqual([
    { url: 'http://api.test/api/v1/integrations/fastmail-calendar', method: 'PATCH', body: { published: true } },
  ]);
});

test('uninstallIntegration deletes by name and surfaces errors', async () => {
  const ok = fakeClient(204);
  await uninstallIntegration(ok.client, 'fastmail-calendar');
  expect(ok.calls).toEqual([
    { url: 'http://api.test/api/v1/integrations/fastmail-calendar', method: 'DELETE', body: null },
  ]);
  const missing = fakeClient(404, {
    error: { code: 'not_found', message: 'Integration is not installed', requestId: 'req-1' },
  });
  await expect(uninstallIntegration(missing.client, 'echo-http')).rejects.toMatchObject({ status: 404 });
});

test('installRequestOf reads only well-formed install approvals', () => {
  const payload: IntegrationInstallPayload = {
    integrationId,
    versionId,
    name: 'fastmail-calendar',
    version: '0.2.0',
    description: release.description,
    summary: 'fastmail-calendar 0.2.0: Reads your calendar.',
    tools: release.tools,
    secrets: release.secrets,
    permissions,
    addsPermissions: true,
  };
  expect(installRequestOf({ kind: 'install', payload })).toEqual(payload);
  expect(installRequestOf({ kind: 'secret', payload })).toBeNull();
  expect(installRequestOf({ kind: 'install', payload: { ...payload, versionId: 'nope' } })).toBeNull();
  const { tools: _tools, ...withoutTools } = payload;
  expect(installRequestOf({ kind: 'install', payload: withoutTools })).toBeNull();
  expect(installRequestOf({ kind: 'install', payload: null })).toBeNull();
});
