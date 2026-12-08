export type Shortcut = { key: string; mod?: boolean; shift?: boolean };

export const SHORTCUTS = {
  commandPalette: { key: 'k', mod: true },
  toggleSidebar: { key: 'b', mod: true },
  newChat: { key: 'o', mod: true, shift: true },
} as const satisfies Record<string, Shortcut>;

type KeyEventLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;

export function matchesShortcut(event: KeyEventLike, shortcut: Shortcut, mac: boolean): boolean {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return (
    event.key.toLowerCase() === shortcut.key &&
    mod === (shortcut.mod ?? false) &&
    event.shiftKey === (shortcut.shift ?? false) &&
    !event.altKey
  );
}

export function shortcutLabel(shortcut: Shortcut, mac: boolean): string {
  const key = shortcut.key.toUpperCase();
  if (mac) {
    return `${shortcut.shift ? '⇧' : ''}${shortcut.mod ? '⌘' : ''}${key}`;
  }
  return [shortcut.mod ? 'Ctrl' : null, shortcut.shift ? 'Shift' : null, key].filter(Boolean).join('+');
}

export function isMacLike(): boolean {
  return typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform);
}
