import { expect, test } from 'bun:test';
import {
  BrowserInputEvent,
  BrowserLiveClientMessage,
  BrowserLiveServerMessage,
  RunnerChunk,
  RunnerHello,
  RunnerMessage,
  RunnerPairPollRequest,
  RunnerRequest,
} from './runner';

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

const BROWSER_MAX_COORD = 10_000;
const BROWSER_MAX_TEXT = 1000;
const BROWSER_MAX_URL = 2048;
const userId = 'c5258e25-d7a5-4071-a9f7-fe4d684b9b08';
const inputEvents: Record<string, [unknown, boolean]> = {
  'click inside bounds': [{ type: 'click', x: 10.5, y: 1280 }, true],
  'click with a negative coordinate': [{ type: 'click', x: -1, y: 0 }, false],
  'click beyond the max coordinate': [{ type: 'click', x: BROWSER_MAX_COORD + 1, y: 0 }, false],
  'click with NaN': [{ type: 'click', x: Number.NaN, y: 0 }, false],
  'click with Infinity': [{ type: 'click', x: Number.POSITIVE_INFINITY, y: 0 }, false],
  'scroll with negative deltas': [{ type: 'scroll', dx: -50, dy: -400 }, true],
  'scroll with an anchor point': [{ type: 'scroll', dx: 0, dy: 100, x: 5, y: 5 }, true],
  'scroll delta out of range': [{ type: 'scroll', dx: 0, dy: -(BROWSER_MAX_COORD + 1) }, false],
  'allowlisted key': [{ type: 'key', key: 'Enter' }, true],
  'key outside the allowlist': [{ type: 'key', key: 'F12' }, false],
  'text at the limit': [{ type: 'text', text: 'a'.repeat(BROWSER_MAX_TEXT) }, true],
  'text over the limit': [{ type: 'text', text: 'a'.repeat(BROWSER_MAX_TEXT + 1) }, false],
  'empty text': [{ type: 'text', text: '' }, false],
  'extra fields': [{ type: 'click', x: 1, y: 1, button: 'right' }, false],
  'unknown type': [{ type: 'drag', x: 1, y: 1 }, false],
};
for (const [name, [event, ok]] of Object.entries(inputEvents)) {
  test(`browser input event: ${name}`, () => {
    expect(BrowserInputEvent.safeParse(event).success).toBe(ok);
    expect(RunnerRequest.safeParse({ v: 1, id: '1', type: 'browser.input', userId, event }).success).toBe(ok);
    expect(BrowserLiveClientMessage.safeParse({ type: 'input', event }).success).toBe(ok);
  });
}

test('browser.live needs a uuid user and frame chunks carry bounded metadata', () => {
  expect(RunnerRequest.safeParse({ v: 1, id: '1', type: 'browser.live', userId }).success).toBe(true);
  expect(RunnerRequest.safeParse({ v: 1, id: '1', type: 'browser.live', userId: '../x' }).success).toBe(false);
  const chunk = { v: 1, type: 'chunk', id: '1', stream: 'frame', data: '/9j/' };
  expect(RunnerChunk.safeParse({ ...chunk, meta: { w: 1280, h: 800, url: 'https://example.com/' } }).success).toBe(
    true,
  );
  expect(RunnerChunk.safeParse({ ...chunk, meta: { w: 0, h: 800 } }).success).toBe(false);
  expect(
    RunnerChunk.safeParse({ ...chunk, meta: { w: 10, h: 10, url: 'x'.repeat(BROWSER_MAX_URL + 1) } }).success,
  ).toBe(false);
  expect(BrowserLiveServerMessage.safeParse({ type: 'frame', data: '/9j/', w: 10, h: 10 }).success).toBe(true);
  expect(BrowserLiveServerMessage.safeParse({ type: 'input-error', code: 'busy' }).success).toBe(true);
});
