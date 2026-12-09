import { expect, test } from 'bun:test';
import type { IntegrationManifest } from '@hector/protocol';
import {
  INTEGRATION_ROLE,
  integrationPod,
  integrationRunnerConfig,
  integrationServerEnv,
  ROLE_LABEL,
} from './integration-pods';

const manifest: IntegrationManifest = {
  name: 'echo-http',
  version: '1.0.0',
  description: 'Echo',
  author: 'user',
  tools: [{ name: 'get', tier: 1, description: 'Get' }],
  allowedHosts: ['httpbin.org'],
  secrets: [],
  runtime: { command: 'bun', entry: 'server.ts' },
  runsOn: 'sandbox',
};

const launch = {
  userId: '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70',
  integrationId: '9a1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70',
  name: 'echo-http',
  versionId: '5b1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70',
  manifest,
  files: { 'server.ts': 'x', 'lib/egress.ts': 'y' },
};

const runtimeClasses: Record<string, { runtimeClassName: string | undefined; want: string | undefined }> = {
  'no runtime class when unset': { runtimeClassName: undefined, want: undefined },
  'an empty runtime class adds nothing': { runtimeClassName: '', want: undefined },
  'the runtime class lands on the pod spec': { runtimeClassName: 'gvisor', want: 'gvisor' },
};

for (const [name, tc] of Object.entries(runtimeClasses)) {
  test(`integration pod spec: ${name}`, () => {
    const pod = integrationPod(
      { namespace: 'hector-sandbox', image: 'sandbox:test', runtimeClassName: tc.runtimeClassName },
      'runner-1',
      launch,
    );
    if (tc.want === undefined) expect(pod.spec).not.toHaveProperty('runtimeClassName');
    else expect(pod.spec).toMatchObject({ runtimeClassName: tc.want });
  });
}

test('integration pods use an emptyDir workspace, the integration role and read-only files', () => {
  const pod = integrationPod({ namespace: 'hector-sandbox', image: 'sandbox:test' }, 'runner-1', launch);
  expect(pod.metadata.labels).toMatchObject({
    [ROLE_LABEL]: INTEGRATION_ROLE,
    'hector.io/integration-id': launch.integrationId,
    'hector.io/integration-version': launch.versionId,
  });
  expect(pod.metadata.labels).not.toHaveProperty('hector.io/integration');
  const spec = JSON.stringify(pod.spec);
  expect(spec).not.toContain('persistentVolumeClaim');
  expect(spec).not.toContain('nix');
  expect(pod.spec).toMatchObject({
    volumes: expect.arrayContaining([
      { name: 'workspace', emptyDir: { sizeLimit: '256Mi' } },
      {
        name: 'app',
        secret: {
          secretName: 'sandbox-runner-1',
          defaultMode: 0o440,
          items: [
            { key: 'file-0', path: 'server.ts' },
            { key: 'file-1', path: 'lib/egress.ts' },
          ],
        },
      },
    ]),
  });
});

test('the MCP server gets the egress URL, its token and a proxy that skips the egress host', () => {
  const env = integrationServerEnv('http://hector-egress.hector.svc:8090', 'hce_token/+');
  expect(env).toEqual({
    BUN_BE_BUN: '1',
    HECTOR_EGRESS_URL: 'http://hector-egress.hector.svc:8090',
    HECTOR_EGRESS_TOKEN: 'hce_token/+',
    HTTPS_PROXY: 'http://hector:hce_token%2F%2B@hector-egress.hector.svc:8090',
    HTTP_PROXY: 'http://hector:hce_token%2F%2B@hector-egress.hector.svc:8090',
    NO_PROXY: 'hector-egress.hector.svc',
  });
  const config = integrationRunnerConfig({
    serverUrl: 'http://broker:8081',
    runnerId: 'r',
    token: 't',
    bunCommand: '/usr/local/bin/hector',
    entry: 'server.ts',
    env,
  });
  expect(config).toMatchObject({
    capabilities: [],
    mcp: { integration: { command: '/usr/local/bin/hector', args: ['server.ts'], cwd: 'app', env } },
  });
});
