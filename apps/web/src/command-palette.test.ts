import { expect, test } from 'bun:test';
import { filterPaletteGroups, type PaletteGroup, type PaletteItem, useCommandPalette } from './command-palette';

const groups: PaletteGroup<PaletteItem>[] = [
  {
    value: 'go',
    label: 'Go to',
    items: [
      { value: 'inbox', title: 'Inbox', keywords: ['notifications'] },
      { value: 'memory', title: 'Memory' },
    ],
  },
  { value: 'settings', label: 'Settings', items: [{ value: 'providers', title: 'Model providers' }] },
  { value: 'empty', label: 'Empty', items: [] },
];

const cases: Record<string, [string, string[]]> = {
  'an empty query keeps every non-empty group': ['', ['inbox', 'memory', 'providers']],
  'matches titles case-insensitively': ['INB', ['inbox']],
  'matches keywords': ['notif', ['inbox']],
  'every term must match': ['model prov', ['providers']],
  'ignores accents': ['mémory', ['memory']],
  'no match leaves nothing': ['zzz', []],
};

for (const [name, [query, expected]] of Object.entries(cases)) {
  test(name, () => {
    const values = filterPaletteGroups(groups, query).flatMap((group) => group.items.map((item) => item.value));
    expect(values).toEqual(expected);
  });
}

test('groups emptied by the filter are dropped', () => {
  expect(filterPaletteGroups(groups, 'inbox').map((group) => group.value)).toEqual(['go']);
});

test('each opening starts a new palette session so the query resets', () => {
  const store = useCommandPalette;
  const before = store.getState().session;
  store.getState().setOpen(true);
  store.getState().setOpen(true);
  store.getState().setOpen(false);
  store.getState().toggle();
  expect(store.getState().open).toBe(true);
  expect(store.getState().session).toBe(before + 2);
});
