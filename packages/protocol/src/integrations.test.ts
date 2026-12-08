import { describe, expect, test } from 'bun:test';
import {
  addsPermissions,
  compareVersions,
  describeManifest,
  IntegrationFiles,
  type IntegrationManifest,
  type IntegrationPermissions,
  IntegrationSource,
  isIntegrationFilePath,
  IntegrationManifest as ManifestSchema,
  permissionsOf,
} from './integrations';

const base: IntegrationManifest = {
  name: 'fastmail-calendar',
  version: '1.2.0',
  description: 'Read and create Fastmail calendar events.',
  author: 'agent',
  tools: [
    { name: 'list_events', tier: 1, description: 'List events in a range.' },
    { name: 'create_event', tier: 3, description: 'Create an event.' },
  ],
  allowedHosts: ['caldav.fastmail.com'],
  secrets: [{ name: 'fastmail', kind: 'password', purpose: 'Fastmail app password for CalDAV' }],
  runtime: { command: 'bun', entry: 'server.ts' },
  runsOn: 'sandbox',
};

function withChanges(changes: Record<string, unknown>): unknown {
  return { ...base, ...changes };
}

describe('IntegrationManifest', () => {
  test('accepts a complete manifest and defaults secrets', () => {
    expect(ManifestSchema.parse(base)).toEqual(base);
    const { secrets: _secrets, ...withoutSecrets } = base;
    expect(ManifestSchema.parse(withoutSecrets).secrets).toEqual([]);
  });

  const invalid: Record<string, unknown> = {
    'a name that is not a slug': withChanges({ name: 'Fastmail Calendar' }),
    'a version that is not semver': withChanges({ version: '1.2' }),
    'a tier above 4': withChanges({ tools: [{ name: 'x', tier: 5, description: 'x' }] }),
    'no tools': withChanges({ tools: [] }),
    'duplicate tool names': withChanges({
      tools: [
        { name: 'x', tier: 1, description: 'x' },
        { name: 'x', tier: 2, description: 'y' },
      ],
    }),
    'an IP host': withChanges({ allowedHosts: ['10.0.0.1'] }),
    'a localhost host': withChanges({ allowedHosts: ['localhost'] }),
    'a nested wildcard host': withChanges({ allowedHosts: ['*.*.example.com'] }),
    'fields secret without fields': withChanges({ secrets: [{ name: 'f', kind: 'fields', purpose: 'p' }] }),
    'oauth secret without provider': withChanges({ secrets: [{ name: 'o', kind: 'oauth', purpose: 'p' }] }),
    'another runtime command': withChanges({ runtime: { command: 'node', entry: 'server.ts' } }),
    'an entry outside the files': withChanges({ runtime: { command: 'bun', entry: '../server.ts' } }),
    'a personal runner': withChanges({ runsOn: 'personal' }),
    'an unknown field': withChanges({ extra: true }),
    'names that overflow a provider tool name': withChanges({
      name: 'a'.repeat(30),
      tools: [{ name: 'b'.repeat(40), tier: 1, description: 'x' }],
    }),
  };
  for (const [name, manifest] of Object.entries(invalid)) {
    test(`rejects ${name}`, () => {
      expect(ManifestSchema.safeParse(manifest).success).toBe(false);
    });
  }
});

describe('integration files', () => {
  const paths: Record<string, [string, boolean]> = {
    'a plain file': ['server.ts', true],
    'a nested file': ['lib/caldav/client.ts', true],
    'a dot file': ['.npmrc', true],
    'a parent segment': ['../server.ts', false],
    'a nested parent segment': ['lib/../../x.ts', false],
    'a current segment': ['./server.ts', false],
    'an absolute path': ['/etc/passwd', false],
    'an empty segment': ['lib//x.ts', false],
    'a backslash': ['lib\\x.ts', false],
  };
  for (const [name, [path, ok]] of Object.entries(paths)) {
    test(`${ok ? 'accepts' : 'rejects'} ${name}`, () => {
      expect(isIntegrationFilePath(path)).toBe(ok);
    });
  }

  test('caps the total size at 512 KiB', () => {
    expect(IntegrationFiles.safeParse({ 'a.ts': 'x'.repeat(512 * 1024 - 4) }).success).toBe(true);
    expect(IntegrationFiles.safeParse({ 'a.ts': 'x'.repeat(512 * 1024) }).success).toBe(false);
  });

  test('rejects an empty set and a hector.json file', () => {
    expect(IntegrationFiles.safeParse({}).success).toBe(false);
    expect(IntegrationFiles.safeParse({ 'hector.json': '{}', 'server.ts': '' }).success).toBe(false);
  });

  test('requires the runtime entry among the files', () => {
    expect(IntegrationSource.safeParse({ manifest: base, files: { 'server.ts': 'x' } }).success).toBe(true);
    expect(IntegrationSource.safeParse({ manifest: base, files: { 'main.ts': 'x' } }).success).toBe(false);
  });
});

describe('permissions', () => {
  const installed = permissionsOf(base);

  test('permissionsOf keeps tools with tiers, hosts and secrets with kinds', () => {
    expect(installed).toEqual({
      tools: [
        { name: 'list_events', tier: 1 },
        { name: 'create_event', tier: 3 },
      ],
      allowedHosts: ['caldav.fastmail.com'],
      secrets: [{ name: 'fastmail', kind: 'password' }],
    });
  });

  const next = (change: Partial<IntegrationPermissions>): IntegrationPermissions => ({ ...installed, ...change });
  const cases: Record<string, [IntegrationPermissions | null, IntegrationPermissions, boolean]> = {
    'a first install': [null, installed, true],
    'identical permissions': [installed, next({}), false],
    'a removed tool': [installed, next({ tools: [{ name: 'list_events', tier: 1 }] }), false],
    'a lower tier': [
      installed,
      next({
        tools: [
          { name: 'list_events', tier: 1 },
          { name: 'create_event', tier: 2 },
        ],
      }),
      false,
    ],
    'a removed host and secret': [installed, next({ allowedHosts: [], secrets: [] }), false],
    'a new tool': [installed, next({ tools: [...installed.tools, { name: 'delete_event', tier: 1 }] }), true],
    'a higher tier': [
      installed,
      next({
        tools: [
          { name: 'list_events', tier: 2 },
          { name: 'create_event', tier: 3 },
        ],
      }),
      true,
    ],
    'a new host': [installed, next({ allowedHosts: ['caldav.fastmail.com', 'api.fastmail.com'] }), true],
    'a new secret': [installed, next({ secrets: [...installed.secrets, { name: 'token', kind: 'api_key' }] }), true],
    'a secret kind change': [installed, next({ secrets: [{ name: 'fastmail', kind: 'oauth' }] }), true],
  };
  for (const [name, [before, after, expected]] of Object.entries(cases)) {
    test(`addsPermissions for ${name} is ${expected}`, () => {
      expect(addsPermissions(before, after)).toBe(expected);
    });
  }
});

describe('describeManifest', () => {
  test('lists tools with tier labels, hosts and secrets in plain English', () => {
    expect(describeManifest(base)).toBe(
      [
        'fastmail-calendar 1.2.0: Read and create Fastmail calendar events.',
        'Tools:',
        '- list_events: reads only (tier 1). List events in a range.',
        '- create_event: acts on outside services (tier 3). Create an event.',
        'Sends requests only to: caldav.fastmail.com.',
        'Uses your secrets:',
        '- fastmail (password): Fastmail app password for CalDAV',
      ].join('\n'),
    );
  });

  test('says when no secrets are used', () => {
    expect(describeManifest({ ...base, secrets: [] })).toContain('Uses none of your secrets.');
  });
});

describe('compareVersions', () => {
  const ordered = ['0.9.9', '1.0.0-alpha', '1.0.0-beta.2', '1.0.0', '1.0.1', '1.2.0', '1.10.0', '2.0.0'];
  test('orders semver versions, prereleases before their release', () => {
    const shuffled = [...ordered].reverse();
    expect(shuffled.sort(compareVersions)).toEqual(ordered);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });
});
