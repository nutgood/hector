import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Listener = (event: unknown) => void;

interface FakeWindow {
  url: string;
  focused: boolean;
  messages: unknown[];
  focus(): Promise<void>;
  postMessage(message: unknown): void;
}

function fakeWindow(url: string): FakeWindow {
  const win: FakeWindow = {
    url,
    focused: false,
    messages: [],
    focus: async () => {
      win.focused = true;
    },
    postMessage: (message) => {
      win.messages.push(message);
    },
  };
  return win;
}

function loadWorker(windows: FakeWindow[] = []) {
  const listeners = new Map<string, Listener>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const self = {
    location: { origin: 'https://hector.test' },
    addEventListener: (name: string, listener: Listener) => listeners.set(name, listener),
    skipWaiting: () => undefined,
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      },
    },
    clients: {
      claim: async () => undefined,
      matchAll: async () => windows,
      openWindow: async (path: string) => {
        opened.push(path);
      },
    },
  };
  const source = readFileSync(join(import.meta.dir, '../../public/sw.js'), 'utf8');
  new Function('self', source)(self);

  async function dispatch(name: string, event: Record<string, unknown>): Promise<void> {
    const pending: Promise<unknown>[] = [];
    listeners.get(name)?.({ ...event, waitUntil: (promise: Promise<unknown>) => pending.push(promise) });
    await Promise.all(pending);
  }
  return { dispatch, shown, opened };
}

const itemId = '3f1c2b4a-6d5e-4f70-8a9b-0c1d2e3f4a50';

function pushEvent(payload: unknown) {
  return { data: { json: () => payload } };
}

test('a push shows the title and body exactly as sent, keyed by the item', async () => {
  const worker = loadWorker();
  await worker.dispatch('push', pushEvent({ title: 'Hector', body: 'Needs you', data: { itemId } }));
  expect(worker.shown).toEqual([
    { title: 'Hector', options: { body: 'Needs you', tag: itemId, data: { path: `/inbox/${itemId}` } } },
  ]);
});

test('a push without a usable payload still shows a content-free notice', async () => {
  const worker = loadWorker();
  await worker.dispatch('push', { data: { json: () => JSON.parse('not json') } });
  await worker.dispatch('push', {});
  expect(worker.shown.map((entry) => [entry.title, entry.options.body, entry.options.data])).toEqual([
    ['Hector', 'New in your inbox', { path: '/inbox' }],
    ['Hector', 'New in your inbox', { path: '/inbox' }],
  ]);
});

test('a malformed item id falls back to the inbox', async () => {
  const worker = loadWorker();
  await worker.dispatch('push', pushEvent({ title: 'Hector', body: 'x', data: { itemId: '../../admin' } }));
  expect(worker.shown[0]?.options.data).toEqual({ path: '/inbox' });
});

function clickEvent(path: string) {
  let closed = false;
  return {
    event: { notification: { data: { path }, close: () => (closed = true) } },
    closed: () => closed,
  };
}

test('a click focuses an open Hector window and routes it', async () => {
  const other = fakeWindow('https://other.test/');
  const mine = fakeWindow('https://hector.test/threads');
  const worker = loadWorker([other, mine]);
  const click = clickEvent(`/inbox/${itemId}`);
  await worker.dispatch('notificationclick', click.event);
  expect(click.closed()).toBe(true);
  expect(mine.focused).toBe(true);
  expect(mine.messages).toEqual([{ type: 'hector.open', path: `/inbox/${itemId}` }]);
  expect(other.focused).toBe(false);
  expect(worker.opened).toEqual([]);
});

test('a click opens a new window when none is open', async () => {
  const worker = loadWorker();
  await worker.dispatch('notificationclick', clickEvent(`/inbox/${itemId}`).event);
  expect(worker.opened).toEqual([`/inbox/${itemId}`]);
});
