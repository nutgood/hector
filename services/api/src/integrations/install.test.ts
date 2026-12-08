import { expect, test } from 'bun:test';
import type { IntegrationManifest } from '@hector/protocol';
import { type IntegrationTarget, installPayload } from './install';
import type { InstallRow, VersionWithFiles } from './store';

const manifest: IntegrationManifest = {
  name: 'fastmail-calendar',
  version: '0.2.0',
  description: 'Reads and adds events in your Fastmail calendar over CalDAV.',
  author: 'agent',
  tools: [
    { name: 'list_events', tier: 1, description: 'List events between two dates.' },
    { name: 'create_event', tier: 3, description: 'Create an event with a title, start and end.' },
  ],
  allowedHosts: ['caldav.fastmail.com'],
  secrets: [{ name: 'fastmail-caldav', kind: 'password', purpose: 'Fastmail app password' }],
  runtime: { command: 'bun', entry: 'server.ts' },
  runsOn: 'sandbox',
};

const integration = {
  id: '6b1e9f2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
  ownerId: 'owner',
  name: manifest.name,
  published: false,
  ownerName: null,
};

function version(id: string, value: IntegrationManifest): VersionWithFiles {
  return {
    id,
    integrationId: integration.id,
    version: value.version,
    manifest: value,
    createdBy: 'agent',
    createdAt: new Date('2026-12-08T00:00:00Z'),
    files: {},
  };
}

const target: IntegrationTarget = {
  integration,
  version: version('7c2f0a3b-4d5e-4f60-9b7c-8d9e0f1a2b3c', manifest),
  source: 'own',
};

test('installPayload carries structured tools, secrets and the description', () => {
  const payload = installPayload(target, null);
  expect(payload).toMatchObject({
    name: 'fastmail-calendar',
    version: '0.2.0',
    description: manifest.description,
    tools: manifest.tools,
    secrets: [{ name: 'fastmail-caldav', kind: 'password', purpose: 'Fastmail app password' }],
    addsPermissions: true,
  });
});

test('installPayload flags only updates that add permissions', () => {
  const older = { ...manifest, version: '0.1.0', tools: manifest.tools.slice(0, 1) };
  const installed: InstallRow = {
    integration,
    version: version('8d3a1b4c-5e6f-4a71-8c8d-9e0f1a2b3c4d', older),
    enabled: true,
  };
  expect(installPayload(target, installed).addsPermissions).toBe(true);
  const same: InstallRow = { ...installed, version: version(installed.version.id, { ...manifest, version: '0.1.0' }) };
  expect(installPayload(target, same).addsPermissions).toBe(false);
});
