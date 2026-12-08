import { expect, test } from 'bun:test';
import { RunnerHello, RunnerMessage, RunnerPairPollRequest, RunnerRequest } from './runner';

test('runner frames require the supported version and validate their payload', () => {
  const hello = {
    v: 1,
    type: 'hello',
    runnerId: 'c5258e25-d7a5-4071-a9f7-fe4d684b9b08',
    version: '1',
    platform: 'linux',
    capabilities: ['shell'],
    allowedDirs: ['/tmp'],
  };
  expect(RunnerHello.safeParse(hello).success).toBe(true);
  expect(RunnerMessage.safeParse({ ...hello, v: 2 }).success).toBe(false);
  expect(
    RunnerRequest.safeParse({ v: 1, type: 'exec', id: '1', command: 'true', cwd: '/tmp', timeoutMs: 1_800_001 })
      .success,
  ).toBe(false);
  expect(
    RunnerMessage.safeParse({ v: 1, type: 'result', id: '1', ok: false, error: { code: 'failed', message: 'failed' } })
      .success,
  ).toBe(true);
  expect(RunnerPairPollRequest.safeParse({ pairingId: hello.runnerId }).success).toBe(false);
});
