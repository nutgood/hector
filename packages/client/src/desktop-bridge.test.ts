import { afterEach, expect, test } from 'bun:test';
import { isDesktop, notify, openExternal, setBadge, showWindow } from './desktop-bridge';

type Recorded = { command: string; args: Record<string, unknown> | undefined };

const scope = globalThis as { __TAURI__?: unknown };

afterEach(() => {
  delete scope.__TAURI__;
});

function installShell(): Recorded[] {
  const calls: Recorded[] = [];
  scope.__TAURI__ = {
    core: {
      invoke: async (command: string, args?: Record<string, unknown>) => {
        calls.push({ command, args });
        return null;
      },
    },
  };
  return calls;
}

test('outside the shell every call is a no-op', async () => {
  expect(isDesktop()).toBe(false);
  await openExternal('https://hector.example.org/native-signin');
  await setBadge(3);
  await notify('needs-you', 'item-1');
  await showWindow();
});

const malformedShells: Record<string, unknown> = {
  'a non-object global': 'tauri',
  'no core': {},
  'a core without invoke': { core: {} },
  'a non-function invoke': { core: { invoke: 'nope' } },
};
for (const [name, value] of Object.entries(malformedShells)) {
  test(`${name} is not the shell`, () => {
    scope.__TAURI__ = value;
    expect(isDesktop()).toBe(false);
  });
}

test('inside the shell each helper invokes its IPC command', async () => {
  const calls = installShell();
  expect(isDesktop()).toBe(true);
  await openExternal('https://hector.example.org/native-signin');
  await setBadge(4);
  await notify('new', 'item-2');
  await showWindow();
  expect(calls).toEqual([
    { command: 'open_external', args: { url: 'https://hector.example.org/native-signin' } },
    { command: 'set_badge', args: { count: 4 } },
    { command: 'notify', args: { kind: 'new', itemId: 'item-2' } },
    { command: 'show_window', args: undefined },
  ]);
});
