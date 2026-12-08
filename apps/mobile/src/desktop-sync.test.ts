import { expect, test } from 'bun:test';
import type { InboxPriority } from '@hector/protocol';
import type { DesktopNotifyKind } from './desktop-bridge';
import { badgeCount, inboxFrame, notifyKind, reconnectDelay, userSocketUrl } from './desktop-sync';

const ITEM = '0b8f3c1e-8f7a-4c47-9d2a-5f3c2e1d0a9b';

const kinds: [InboxPriority, DesktopNotifyKind][] = [
  ['blocker', 'needs-you'],
  ['timely', 'new'],
  ['normal', 'new'],
];
for (const [priority, expected] of kinds) {
  test(`a ${priority} item notifies as ${expected}`, () => {
    expect(notifyKind(priority)).toBe(expected);
  });
}

const frames: Record<string, [unknown, ReturnType<typeof inboxFrame>]> = {
  'an inbox frame': [
    JSON.stringify({ type: 'inbox', itemId: ITEM, priority: 'blocker' }),
    { type: 'inbox', itemId: ITEM, priority: 'blocker' },
  ],
  'the hello frame': [JSON.stringify({ type: 'hello', userId: ITEM, deviceId: ITEM }), null],
  'a pong': [JSON.stringify({ type: 'pong' }), null],
  'extra content is refused': [JSON.stringify({ type: 'inbox', itemId: ITEM, priority: 'normal', title: 'x' }), null],
  'a bad item id': [JSON.stringify({ type: 'inbox', itemId: '../admin', priority: 'normal' }), null],
  'an unknown priority': [JSON.stringify({ type: 'inbox', itemId: ITEM, priority: 'urgent' }), null],
  'not json': ['{', null],
  'binary data': [new ArrayBuffer(4), null],
};
for (const [name, [data, expected]] of Object.entries(frames)) {
  test(`inbox frame: ${name}`, () => {
    expect(inboxFrame(data)).toEqual(expected);
  });
}

const badges: Record<string, [number, number, number]> = {
  'nothing open': [0, 0, 0],
  'unread only': [3, 0, 3],
  'a new blocker is also unread': [1, 1, 1],
  'a read blocker still counts': [0, 2, 2],
  'the larger wins': [4, 2, 4],
};
for (const [name, [unread, blockers, expected]] of Object.entries(badges)) {
  test(`badge: ${name}`, () => {
    expect(badgeCount(unread, blockers)).toBe(expected);
  });
}

const sockets: Record<string, [string, string]> = {
  https: ['https://hector.example.org', 'wss://hector.example.org/api/v1/ws'],
  'trailing slash': ['https://hector.example.org/', 'wss://hector.example.org/api/v1/ws'],
  'local http': ['http://localhost:19310', 'ws://localhost:19310/api/v1/ws'],
};
for (const [name, [base, expected]] of Object.entries(sockets)) {
  test(`socket url: ${name}`, () => {
    expect(userSocketUrl(base)).toBe(expected);
  });
}

test('reconnects back off up to a minute', () => {
  expect([0, 1, 2, 3, 4, 5, 10].map(reconnectDelay)).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000]);
});
