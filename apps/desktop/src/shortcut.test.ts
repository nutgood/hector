import { expect, test } from 'bun:test';
import { acceleratorFromKey, type KeyPress, shortcutKeys } from './shortcut';

const none: KeyPress = { code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

const presses: Record<string, [Partial<KeyPress>, string | null]> = {
  'option space': [{ code: 'Space', altKey: true }, 'Alt+Space'],
  'command shift h': [{ code: 'KeyH', metaKey: true, shiftKey: true }, 'Shift+Super+KeyH'],
  'all modifiers in mac order': [
    { code: 'Digit1', altKey: true, ctrlKey: true, metaKey: true, shiftKey: true },
    'Control+Alt+Shift+Super+Digit1',
  ],
  'shift alone is not enough': [{ code: 'KeyH', shiftKey: true }, null],
  'a bare key is not enough': [{ code: 'Space' }, null],
  'a modifier on its own waits for a key': [{ code: 'AltLeft', altKey: true }, null],
  'escape cancels': [{ code: 'Escape', altKey: true }, null],
};
for (const [name, [press, expected]] of Object.entries(presses)) {
  test(`accelerator: ${name}`, () => {
    expect(acceleratorFromKey({ ...none, ...press })).toBe(expected);
  });
}

const labels: Record<string, [string, string[]]> = {
  default: ['Alt+Space', ['⌥', 'Space']],
  letters: ['Shift+Super+KeyH', ['⇧', '⌘', 'H']],
  digits: ['Control+Digit1', ['⌃', '1']],
  'command or control': ['CommandOrControl+Shift+Period', ['⌘', '⇧', '.']],
  arrows: ['Alt+ArrowUp', ['⌥', '↑']],
  'a key named like a modifier stays a key': ['Alt+Shift', ['⌥', 'Shift']],
};
for (const [name, [accelerator, expected]] of Object.entries(labels)) {
  test(`keys: ${name}`, () => {
    expect(shortcutKeys(accelerator)).toEqual(expected);
  });
}
