import { expect, test } from 'bun:test';
import { matchesShortcut, SHORTCUTS, shortcutLabel } from './shortcuts';

function key(key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey', boolean>> = {}) {
  return { key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods };
}

const matchCases: Record<string, [ReturnType<typeof key>, boolean, boolean]> = {
  'cmd+k on a mac': [key('k', { metaKey: true }), true, true],
  'ctrl+k on a mac is not the palette': [key('k', { ctrlKey: true }), true, false],
  'ctrl+k elsewhere': [key('k', { ctrlKey: true }), false, true],
  'cmd+k elsewhere is not the palette': [key('k', { metaKey: true }), false, false],
  'cmd+shift+k is not the palette': [key('K', { metaKey: true, shiftKey: true }), true, false],
  'a bare k': [key('k'), true, false],
};

for (const [name, [event, mac, expected]] of Object.entries(matchCases)) {
  test(`palette shortcut: ${name}`, () => {
    expect(matchesShortcut(event, SHORTCUTS.commandPalette, mac)).toBe(expected);
  });
}

test('new chat takes shift and matches an uppercase key', () => {
  expect(matchesShortcut(key('O', { metaKey: true, shiftKey: true }), SHORTCUTS.newChat, true)).toBe(true);
});

test('labels follow the platform', () => {
  expect(shortcutLabel(SHORTCUTS.commandPalette, true)).toBe('⌘K');
  expect(shortcutLabel(SHORTCUTS.newChat, true)).toBe('⇧⌘O');
  expect(shortcutLabel(SHORTCUTS.newChat, false)).toBe('Ctrl+Shift+O');
});
