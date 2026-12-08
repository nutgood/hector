export interface KeyPress {
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

const MODIFIER_CODES = new Set([
  'AltLeft',
  'AltRight',
  'ControlLeft',
  'ControlRight',
  'MetaLeft',
  'MetaRight',
  'ShiftLeft',
  'ShiftRight',
  'CapsLock',
  'Fn',
]);

const MODIFIER_ORDER = ['Control', 'Alt', 'Shift', 'Super'] as const;

const MODIFIER_GLYPHS: Record<string, string> = {
  control: '⌃',
  ctrl: '⌃',
  alt: '⌥',
  option: '⌥',
  shift: '⇧',
  super: '⌘',
  cmd: '⌘',
  command: '⌘',
  meta: '⌘',
  commandorcontrol: '⌘',
  cmdorctrl: '⌘',
};

const KEY_LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Enter: '↵',
  Backspace: '⌫',
  Tab: '⇥',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
};

export function acceleratorFromKey(press: KeyPress): string | null {
  if (MODIFIER_CODES.has(press.code) || press.code === '' || press.code === 'Escape') {
    return null;
  }
  if (!press.altKey && !press.ctrlKey && !press.metaKey) {
    return null;
  }
  const held: Record<(typeof MODIFIER_ORDER)[number], boolean> = {
    Control: press.ctrlKey,
    Alt: press.altKey,
    Shift: press.shiftKey,
    Super: press.metaKey,
  };
  const modifiers = MODIFIER_ORDER.filter((modifier) => held[modifier]);
  return [...modifiers, press.code].join('+');
}

function keyLabel(code: string): string {
  const known = KEY_LABELS[code];
  if (known !== undefined) {
    return known;
  }
  const letterOrDigit = /^(?:Key|Digit|Numpad)(.)$/.exec(code);
  return letterOrDigit?.[1] ?? code;
}

export function shortcutKeys(accelerator: string): string[] {
  const parts = accelerator
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return parts.map((part, index) => {
    const glyph = MODIFIER_GLYPHS[part.toLowerCase()];
    return glyph !== undefined && index < parts.length - 1 ? glyph : keyLabel(part);
  });
}
