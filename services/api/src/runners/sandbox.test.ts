import { expect, test } from 'bun:test';
import { z } from 'zod';
import { formatterPod, poolRunnerPod, poolVolumePvc, sandboxPod, sandboxSecret } from './sandbox';

const spec = {
  namespace: 'hector-sandbox',
  image: 'sandbox:test',
  storageClass: undefined,
  serverUrl: 'http://broker',
};
const runnerId = '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70';

const BrowserSection = z.object({
  browser: z.object({ enabled: z.boolean(), trustedOrigins: z.array(z.string()).optional() }),
});

function browserOf(secret: ReturnType<typeof sandboxSecret>) {
  const data = secret.stringData;
  if (typeof data !== 'object' || data === null || !('runner.json' in data)) throw new Error('runner.json missing');
  return BrowserSection.parse(JSON.parse(String(data['runner.json']))).browser;
}

const cases: Record<string, { origins: string[] | undefined; want: string[] | undefined }> = {
  'no test origins by default': { origins: undefined, want: undefined },
  'an empty list adds nothing': { origins: [], want: undefined },
  'test origins become the runner browser trusted origins': {
    origins: ['http://127.0.0.1:8099'],
    want: ['http://127.0.0.1:8099'],
  },
};

for (const [name, tc] of Object.entries(cases)) {
  test(`sandbox runner config: ${name}`, () => {
    const browser = browserOf(sandboxSecret({ ...spec, browserTestOrigins: tc.origins }, runnerId, 'token'));
    expect(browser.enabled).toBe(true);
    expect(browser.trustedOrigins).toEqual(tc.want);
  });
}

const runtimeClasses: Record<string, { runtimeClassName: string | undefined; want: string | undefined }> = {
  'no runtime class when unset': { runtimeClassName: undefined, want: undefined },
  'an empty runtime class adds nothing': { runtimeClassName: '', want: undefined },
  'the runtime class lands on the pod spec': { runtimeClassName: 'gvisor', want: 'gvisor' },
};

for (const [name, tc] of Object.entries(runtimeClasses)) {
  test(`sandbox pod spec: ${name}`, () => {
    const pod = sandboxPod({ ...spec, runtimeClassName: tc.runtimeClassName }, runnerId);
    if (tc.want === undefined) expect(pod.spec).not.toHaveProperty('runtimeClassName');
    else expect(pod.spec).toMatchObject({ runtimeClassName: tc.want });
  });
}

test('a claimed pool volume is what the sandbox pod mounts', () => {
  const volumesOf = (pod: ReturnType<typeof sandboxPod>): unknown => (pod.spec as { volumes: unknown }).volumes;
  expect(volumesOf(sandboxPod(spec, runnerId, 'pool-7'))).toContainEqual({
    name: 'workspace',
    persistentVolumeClaim: { claimName: 'pool-7' },
  });
  expect(volumesOf(sandboxPod(spec, runnerId))).toContainEqual({
    name: 'workspace',
    persistentVolumeClaim: { claimName: `sandbox-${runnerId}` },
  });
});

test('a pool volume carries the pool labels and the sandbox size and class', () => {
  const volume = poolVolumePvc({ namespace: 'hector-sandbox', storageClass: 'fast' }, 'pool-7');
  expect(volume.metadata).toMatchObject({
    name: 'pool-7',
    namespace: 'hector-sandbox',
    labels: { 'app.kubernetes.io/part-of': 'hector', 'hector.io/pool': 'volume' },
  });
  expect(volume.spec).toMatchObject({
    accessModes: ['ReadWriteOnce'],
    resources: { requests: { storage: '20Gi' } },
    storageClassName: 'fast',
  });
  expect(poolVolumePvc({ namespace: 'hector-sandbox', storageClass: undefined }, 'pool-7').spec).not.toHaveProperty(
    'storageClassName',
  );
});

const nixRunnerPods: Record<string, ReturnType<typeof sandboxPod>> = {
  'a sandbox runner pod': sandboxPod(spec, runnerId),
  'a pool runner pod': poolRunnerPod(spec, runnerId),
};

for (const [name, pod] of Object.entries(nixRunnerPods)) {
  test(`${name} mounts /nix from the workspace volume behind a nix-dir init container`, () => {
    const podSpec = pod.spec as { containers: { volumeMounts: unknown[] }[]; initContainers: unknown[] };
    expect(podSpec.containers[0]?.volumeMounts).toContainEqual({
      name: 'workspace',
      mountPath: '/nix',
      subPath: '.nix',
    });
    expect(podSpec.initContainers).toEqual([
      {
        name: 'nix-dir',
        image: 'sandbox:test',
        imagePullPolicy: 'IfNotPresent',
        command: ['install', '-d', '/workspace/.nix'],
        securityContext: {
          allowPrivilegeEscalation: false,
          readOnlyRootFilesystem: true,
          capabilities: { drop: ['ALL'] },
        },
        resources: { requests: { cpu: '10m', memory: '32Mi' }, limits: { cpu: '200m', memory: '128Mi' } },
        volumeMounts: [{ name: 'workspace', mountPath: '/workspace' }],
      },
    ]);
  });
}

for (const [name, tc] of Object.entries(runtimeClasses)) {
  test(`formatter pod spec: ${name}`, () => {
    const pod = formatterPod(
      { namespace: 'hector-sandbox', image: 'sandbox:test', runtimeClassName: tc.runtimeClassName },
      'pool-7',
    );
    if (tc.want === undefined) expect(pod.spec).not.toHaveProperty('runtimeClassName');
    else expect(pod.spec).toMatchObject({ runtimeClassName: tc.want });
  });
}

test('the formatter pod formats the volume once with sandbox restrictions and no config', () => {
  const pod = formatterPod({ namespace: 'hector-sandbox', image: 'sandbox:test' }, 'pool-7');
  expect(pod.metadata).toMatchObject({
    name: 'pool-7',
    labels: { 'app.kubernetes.io/part-of': 'hector', 'hector.io/pool': 'volume' },
  });
  expect(pod.metadata.labels).not.toHaveProperty('hector.io/role');
  expect(JSON.stringify(pod.spec)).not.toContain('nix');
  expect(pod.spec).toMatchObject({
    restartPolicy: 'Never',
    securityContext: { runAsNonRoot: true, runAsUser: 10001, runAsGroup: 10001, fsGroup: 10001 },
    volumes: [{ name: 'workspace', persistentVolumeClaim: { claimName: 'pool-7' } }],
  });
  expect((pod.spec as { containers: unknown[] }).containers[0]).toMatchObject({
    image: 'sandbox:test',
    args: ['runner', 'format-workspace'],
    workingDir: '/workspace',
    securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
    volumeMounts: [{ name: 'workspace', mountPath: '/workspace' }],
  });
});
