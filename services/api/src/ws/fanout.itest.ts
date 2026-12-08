import { afterAll, beforeAll, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { createNotifications, type Notifications } from '@hector/db';
import { createTestDatabase, type TestDatabase } from '@hector/db/testing';
import { testDeps } from '../test-helpers';
import { createWsFanout, type WsFanout } from './fanout';
import { createWsHub } from './hub';

const TIMEOUT_MS = 60_000;
const SETTLE_MS = 300;

let tdb: TestDatabase;
const opened: Notifications[] = [];

beforeAll(async () => {
  tdb = await createTestDatabase();
}, TIMEOUT_MS);

afterAll(async () => {
  for (const notifications of opened) await notifications.close();
  await tdb.close();
}, TIMEOUT_MS);

interface Pod {
  fanout: WsFanout;
  logs: string[];
  socket(userId: string): unknown[];
}

async function startPod(): Promise<Pod> {
  const hub = createWsHub();
  const notifications = createNotifications(tdb.appUrl);
  opened.push(notifications);
  const { deps, logs } = testDeps();
  const fanout = createWsFanout({ hub, notifications, logger: deps.logger });
  await fanout.start();
  return {
    fanout,
    logs,
    socket(userId) {
      const frames: unknown[] = [];
      hub.add({
        session: { userId, deviceId: randomUUID(), tokenHash: new Uint8Array(), via: 'cookie' },
        close: () => {},
        send: (data) => frames.push(JSON.parse(data)),
      });
      return frames;
    },
  };
}

async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for a fan-out frame');
    await Bun.sleep(20);
  }
}

test(
  'a frame published on one pod reaches the user on every pod exactly once',
  async () => {
    const a = await startPod();
    const b = await startPod();
    const userId = randomUUID();
    const onA = a.socket(userId);
    const onB = b.socket(userId);
    const otherUserOnB = b.socket(randomUUID());
    const frame = { type: 'approval', approvalId: randomUUID() };

    a.fanout.sendToUser(userId, frame);
    await until(() => onB.length > 0);
    await Bun.sleep(SETTLE_MS);

    expect(onA).toEqual([frame]);
    expect(onB).toEqual([frame]);
    expect(otherUserOnB).toEqual([]);
  },
  TIMEOUT_MS,
);

test(
  'a frame over the NOTIFY limit stays on the publishing pod and is logged',
  async () => {
    const a = await startPod();
    const b = await startPod();
    const userId = randomUUID();
    const onA = a.socket(userId);
    const onB = b.socket(userId);
    const frame = { type: 'large', text: 'x'.repeat(8000) };

    a.fanout.sendToUser(userId, frame);
    const small = { type: 'inbox', itemId: randomUUID(), priority: 'normal' };
    a.fanout.sendToUser(userId, small);
    await until(() => onB.length > 0);
    await Bun.sleep(SETTLE_MS);

    expect(onA).toEqual([frame, small]);
    expect(onB).toEqual([small]);
    expect(a.logs.some((line) => line.includes('too large to fan out'))).toBe(true);
  },
  TIMEOUT_MS,
);
