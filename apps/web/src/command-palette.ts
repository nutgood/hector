import { create } from 'zustand';

export type PaletteItem = {
  value: string;
  title: string;
  keywords?: readonly string[];
};

export type PaletteGroup<T extends PaletteItem> = {
  value: string;
  label: string;
  items: T[];
};

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function matches(item: PaletteItem, terms: string[]): boolean {
  const haystack = normalize([item.title, ...(item.keywords ?? [])].join(' '));
  return terms.every((term) => haystack.includes(term));
}

export function filterPaletteGroups<T extends PaletteItem>(
  groups: readonly PaletteGroup<T>[],
  query: string,
): PaletteGroup<T>[] {
  const terms = normalize(query).split(' ').filter(Boolean);
  if (terms.length === 0) {
    return groups.filter((group) => group.items.length > 0);
  }
  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => matches(item, terms)) }))
    .filter((group) => group.items.length > 0);
}

type PaletteState = {
  open: boolean;
  session: number;
  setOpen: (open: boolean) => void;
  toggle: () => void;
};

export const useCommandPalette = create<PaletteState>((set) => ({
  open: false,
  session: 0,
  setOpen: (open) => set((state) => (open === state.open ? state : { open, session: state.session + (open ? 1 : 0) })),
  toggle: () => set((state) => ({ open: !state.open, session: state.session + (state.open ? 0 : 1) })),
}));
