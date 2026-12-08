import { expect, test } from 'bun:test';
import { z } from 'zod';
import { sandboxPod, sandboxSecret } from './sandbox';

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
