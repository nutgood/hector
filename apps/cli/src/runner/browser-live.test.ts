import { describe, expect, test } from 'bun:test';
import { createPathPolicy, createPathResolver } from '../paths';
import type { BrowserHost } from './browser';
import { createFrameThrottle } from './browser-live';
import { createDispatcher } from './dispatch';

function fakeTimers() {
  let now = 0;
  const timers: { at: number; run: () => void }[] = [];
  return {
    now: () => now,
    schedule(run: () => void, ms: number) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => {
        timers.splice(timers.indexOf(timer), 1);
      };
    },
    advanceTo(at: number) {
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const due = timers[0];
        if (due === undefined || due.at > at) break;
        timers.shift();
        now = due.at;
        due.run();
      }
      now = at;
    },
  };
}

describe('frame throttle', () => {
  const cases: Record<string, { offers: number[]; until: number; emitted: [number, number][] }> = {
    'first frame goes out immediately': { offers: [0], until: 0, emitted: [[0, 0]] },
    'frames inside the interval are dropped except the latest, sent on the trailing edge': {
      offers: [0, 100, 200, 300],
      until: 1000,
      emitted: [
        [0, 0],
        [500, 300],
      ],
    },
    'a steady 10 fps source is cut to 2 fps': {
      offers: Array.from({ length: 20 }, (_, i) => i * 100),
      until: 2500,
      emitted: [
        [0, 0],
        [500, 400],
        [1000, 900],
        [1500, 1400],
        [2000, 1900],
      ],
    },
    'frames spaced beyond the interval all pass': {
      offers: [0, 600, 1200],
      until: 1200,
      emitted: [
        [0, 0],
        [600, 600],
        [1200, 1200],
      ],
    },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => {
      const clock = fakeTimers();
      const emitted: [number, number][] = [];
      const throttle = createFrameThrottle<number>({
        intervalMs: 500,
        now: clock.now,
        schedule: clock.schedule,
        emit: (offeredAt) => emitted.push([clock.now(), offeredAt]),
      });
      for (const at of tc.offers) {
        clock.advanceTo(at);
        throttle.offer(at);
      }
      clock.advanceTo(tc.until);
      expect(emitted).toEqual(tc.emitted);
    });
  }

  test('stop drops a pending frame', () => {
    const clock = fakeTimers();
    const emitted: number[] = [];
    const throttle = createFrameThrottle<number>({
      intervalMs: 500,
      now: clock.now,
      schedule: clock.schedule,
      emit: (item) => emitted.push(item),
    });
    throttle.offer(1);
    clock.advanceTo(100);
    throttle.offer(2);
    throttle.stop();
    clock.advanceTo(1000);
    expect(emitted).toEqual([1]);
  });
});

describe('dispatcher live routing', () => {
  const home = '/nonexistent-home';
  const resolver = createPathResolver(createPathPolicy({ allowedDirs: ['/tmp'], home, sandbox: true }), home);
  const userId = '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70';
  const idle: BrowserHost = {
    probe: async () => [],
    tools: () => [],
    call: async () => ({ ok: true, value: null }),
    instances: () => [],
    retain: () => undefined,
    stop: async () => undefined,
  };
  const requests: Record<string, Record<string, unknown>> = {
    'browser.live': { type: 'browser.live', userId },
    'browser.input': { type: 'browser.input', userId, event: { type: 'text', text: 'hi' } },
  };
  const cases: Record<string, { capabilities: string[]; withHost: boolean; code: string }> = {
    'capability off': { capabilities: [], withHost: true, code: 'capability_disabled' },
    'no host configured': { capabilities: ['browser'], withHost: false, code: 'browser_not_running' },
    'no running instance': { capabilities: ['browser'], withHost: true, code: 'browser_not_running' },
  };
  for (const [type, request] of Object.entries(requests)) {
    for (const [name, tc] of Object.entries(cases)) {
      test(`${type}: ${name}`, async () => {
        const sent: unknown[] = [];
        const dispatcher = createDispatcher({
          resolver,
          capabilities: tc.capabilities,
          envAllowlist: [],
          processEnv: {},
          ...(tc.withHost ? { browser: idle } : {}),
          log: () => undefined,
        });
        await dispatcher.handle({ v: 1, id: 'l1', ...request }, (frame) => sent.push(frame));
        expect(sent).toEqual([
          { v: 1, type: 'result', id: 'l1', ok: false, error: expect.objectContaining({ code: tc.code }) },
        ]);
      });
    }
  }
});
