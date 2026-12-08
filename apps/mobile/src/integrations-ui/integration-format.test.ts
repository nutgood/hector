import { expect, test } from 'bun:test';
import type { IntegrationListItem, IntegrationManifest, IntegrationPermissions } from '@hector/protocol';
import { describeManifest, permissionsOf } from '@hector/protocol';
import {
  addedText,
  diffRows,
  diffStats,
  groupIntegrations,
  hasUpdate,
  permissionLine,
  permissionView,
  resolvedInstallLabel,
  summaryDetails,
  tierLabel,
  tierTag,
  uninstallCopy,
  type VersionAction,
  versionAction,
  versionActionLabel,
} from './integration-format';

const manifest: IntegrationManifest = {
  name: 'fastmail-calendar',
  version: '0.2.0',
  description: 'Reads and creates events in your Fastmail calendar over CalDAV.',
  author: 'agent',
  tools: [
    { name: 'list_events', tier: 1, description: 'List events between two dates.' },
    { name: 'create_event', tier: 3, description: 'Create an event: title, start (time) and end.' },
  ],
  allowedHosts: ['caldav.fastmail.com'],
  secrets: [{ name: 'fastmail-caldav', kind: 'password', purpose: 'Fastmail app password (calendar only)' }],
  runtime: { command: 'bun', entry: 'server.ts' },
  runsOn: 'sandbox',
};

const installed: IntegrationPermissions = {
  tools: [
    { name: 'list_events', tier: 1 },
    { name: 'create_event', tier: 2 },
    { name: 'old_tool', tier: 1 },
  ],
  allowedHosts: ['caldav.fastmail.com', 'www.fastmail.com'],
  secrets: [],
};

const item: IntegrationListItem = {
  name: 'fastmail-calendar',
  source: 'own',
  ownerId: '6b1e9f2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
  published: false,
  description: manifest.description,
  latest: { id: '7c2f0a3b-4d5e-4f60-9b7c-8d9e0f1a2b3c', version: '0.2.0' },
  summary: describeManifest(manifest),
  permissions: permissionsOf(manifest),
  installed: null,
};

test('tier labels follow the spec tiers', () => {
  expect([1, 2, 3, 4, 9].map(tierLabel)).toEqual(['read', 'write', 'external', 'shell/secrets', 'unknown']);
  expect(tierTag(3)).toBe('tier 3 · external');
});

test('summaryDetails reads back what describeManifest wrote', () => {
  expect(summaryDetails(describeManifest(manifest))).toEqual({
    description: manifest.description,
    tools: {
      list_events: 'List events between two dates.',
      create_event: 'Create an event: title, start (time) and end.',
    },
    secrets: { 'fastmail-caldav': 'Fastmail app password (calendar only)' },
  });
});

test('summaryDetails tolerates a manifest without secrets and a free-form summary', () => {
  const plain = describeManifest({ ...manifest, secrets: [] });
  expect(summaryDetails(plain).secrets).toEqual({});
  expect(summaryDetails('Just a sentence.')).toEqual({ description: 'Just a sentence.', tools: {}, secrets: {} });
});

test('permissionView marks nothing on a first install', () => {
  const view = permissionView(permissionsOf(manifest), null);
  expect(view.tools.map((tool) => tool.change)).toEqual([null, null]);
  expect(view.hosts).toEqual([{ host: 'caldav.fastmail.com', isNew: false }]);
  expect(view.secrets[0]?.isNew).toBe(false);
  expect(view.removed).toEqual({ tools: [], hosts: [], secrets: [] });
  expect(addedText(view)).toBeNull();
});

test('permissionView marks new and raised permissions against the installed version', () => {
  const next: IntegrationPermissions = {
    tools: [
      { name: 'list_events', tier: 1 },
      { name: 'create_event', tier: 3 },
      { name: 'delete_event', tier: 3 },
    ],
    allowedHosts: ['caldav.fastmail.com', 'api.fastmail.com'],
    secrets: [{ name: 'fastmail-caldav', kind: 'password' }],
  };
  const view = permissionView(next, installed, summaryDetails(describeManifest(manifest)));
  expect(view.tools).toEqual([
    { name: 'list_events', tier: 1, change: null, fromTier: null, description: 'List events between two dates.' },
    {
      name: 'create_event',
      tier: 3,
      change: 'raised',
      fromTier: 2,
      description: 'Create an event: title, start (time) and end.',
    },
    { name: 'delete_event', tier: 3, change: 'new', fromTier: null, description: null },
  ]);
  expect(view.hosts).toEqual([
    { host: 'caldav.fastmail.com', isNew: false },
    { host: 'api.fastmail.com', isNew: true },
  ]);
  expect(view.secrets[0]).toMatchObject({ name: 'fastmail-caldav', isNew: true });
  expect(view.removed).toEqual({ tools: ['old_tool'], hosts: ['www.fastmail.com'], secrets: [] });
  expect(addedText(view)).toBe('adds 1 tool · 1 higher tier · 1 host · 1 secret');
});

test('permissionLine lists tool count and hosts', () => {
  expect(permissionLine(permissionsOf(manifest))).toBe('2 tools · caldav.fastmail.com');
  expect(permissionLine({ tools: [{ name: 'a', tier: 1 }], allowedHosts: [], secrets: [] })).toBe('1 tool');
});

test('groupIntegrations splits installed, drafts, household and catalog, sorted by name', () => {
  const installedItem = {
    ...item,
    name: 'b',
    installed: { versionId: item.latest.id ?? '', version: '0.2.0', enabled: true },
  };
  const draft = { ...item, name: 'a' };
  const household = { ...item, name: 'c', source: 'household' as const };
  const householdInstalled = { ...installedItem, name: 'a2', source: 'household' as const };
  const catalog = { ...item, name: 'd', source: 'catalog' as const };
  expect(groupIntegrations([catalog, household, installedItem, draft, householdInstalled])).toEqual({
    installed: [householdInstalled, installedItem],
    drafts: [draft],
    household: [household],
    catalog: [catalog],
  });
});

const versionCases: Record<string, { installed: string | null; version: string; want: VersionAction | null }> = {
  'not installed installs': { installed: null, version: '0.1.0', want: 'install' },
  'same version has no action': { installed: '0.2.0', version: '0.2.0', want: null },
  'older version rolls back': { installed: '0.2.0', version: '0.1.0', want: 'rollback' },
  'newer version updates': { installed: '0.2.0', version: '0.10.0', want: 'update' },
};

for (const [name, tc] of Object.entries(versionCases)) {
  test(`versionAction: ${name}`, () => {
    const state =
      tc.installed === null ? null : { versionId: `id-${tc.installed}`, version: tc.installed, enabled: true };
    expect(versionAction(tc.version, `id-${tc.version}`, { ...item, installed: state })).toBe(tc.want);
  });
}

test('versionActionLabel and hasUpdate', () => {
  expect(versionActionLabel('rollback', '0.1.0')).toBe('Roll back to 0.1.0');
  expect(versionActionLabel('update', '0.3.0')).toBe('Install 0.3.0');
  expect(hasUpdate({ ...item, installed: { versionId: 'x', version: '0.1.0', enabled: true } })).toBe(true);
  expect(hasUpdate({ ...item, installed: { versionId: 'x', version: '0.2.0', enabled: true } })).toBe(false);
  expect(hasUpdate(item)).toBe(false);
});

test('uninstallCopy words own and household integrations differently', () => {
  const own = uninstallCopy({ ...item, published: true }, 2);
  expect(own.title).toBe('Delete fastmail-calendar');
  expect(own.action).toBe('Delete integration');
  expect(own.body).toContain('all 2 versions');
  expect(own.body).toContain('Household members who installed it lose it too.');
  expect(uninstallCopy(item, 1).body).toContain('its only version');
  expect(uninstallCopy(item, 1).body).not.toContain('Household');
  const household = uninstallCopy({ ...item, source: 'household' }, null);
  expect(household.title).toBe('Uninstall fastmail-calendar');
  expect(household.action).toBe('Uninstall');
  expect(household.body).toContain('The household copy stays');
});

test('resolvedInstallLabel collapses each outcome to one line', () => {
  expect(resolvedInstallLabel('approved', 'echo-http', '1.0.0')).toBe('installed · echo-http 1.0.0');
  expect(resolvedInstallLabel('denied', 'echo-http', '1.0.0')).toBe('install cancelled');
  expect(resolvedInstallLabel('expired', 'echo-http', '1.0.0')).toBe('install request expired');
});

test('diffRows numbers lines, signs them and folds unchanged runs beyond the context', () => {
  const lines = [
    ...Array.from({ length: 6 }, (_, index) => ({ op: 'same' as const, text: `a${index + 1}` })),
    { op: 'del' as const, text: 'old' },
    { op: 'add' as const, text: 'new' },
    ...Array.from({ length: 5 }, (_, index) => ({ op: 'same' as const, text: `b${index + 1}` })),
  ];
  const rows = diffRows(lines, 2);
  expect(rows[0]).toEqual({ kind: 'gap', count: 4 });
  expect(rows.slice(1, 5)).toEqual([
    { kind: 'line', op: 'same', sign: ' ', text: 'a5', oldNo: 5, newNo: 5 },
    { kind: 'line', op: 'same', sign: ' ', text: 'a6', oldNo: 6, newNo: 6 },
    { kind: 'line', op: 'del', sign: '-', text: 'old', oldNo: 7, newNo: null },
    { kind: 'line', op: 'add', sign: '+', text: 'new', oldNo: null, newNo: 7 },
  ]);
  expect(rows.slice(5)).toEqual([
    { kind: 'line', op: 'same', sign: ' ', text: 'b1', oldNo: 8, newNo: 8 },
    { kind: 'line', op: 'same', sign: ' ', text: 'b2', oldNo: 9, newNo: 9 },
    { kind: 'gap', count: 3 },
  ]);
});

test('diffRows shows a lone unchanged line instead of folding it', () => {
  const lines = [
    { op: 'add' as const, text: 'top' },
    ...Array.from({ length: 3 }, (_, index) => ({ op: 'same' as const, text: `m${index + 1}` })),
    { op: 'add' as const, text: 'bottom' },
  ];
  expect(diffRows(lines, 1).map((row) => (row.kind === 'line' ? row.text : `gap ${row.count}`))).toEqual([
    'top',
    'm1',
    'm2',
    'm3',
    'bottom',
  ]);
});

test('diffRows keeps a new file whole and diffStats counts changes', () => {
  const lines = [
    { op: 'add' as const, text: 'one' },
    { op: 'add' as const, text: 'two' },
  ];
  expect(diffRows(lines).map((row) => (row.kind === 'line' ? `${row.sign}${row.newNo}` : 'gap'))).toEqual(['+1', '+2']);
  expect(
    diffStats([
      { path: 'a.ts', status: 'added', lines },
      {
        path: 'b.ts',
        status: 'changed',
        lines: [
          { op: 'del', text: 'x' },
          { op: 'same', text: 'y' },
        ],
      },
    ]),
  ).toEqual({ added: 2, removed: 1 });
});
