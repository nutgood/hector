import type { LucideIcon } from 'lucide-react';

export type SettingsGroupKey = 'account' | 'assistant' | 'vault' | 'admin' | 'about';

export type SettingsPageMeta = {
  label: string;
  icon: LucideIcon;
  group: SettingsGroupKey;
  order: number;
  adminOnly?: boolean;
  keywords?: readonly string[];
};

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    settingsPage?: SettingsPageMeta;
  }
}

export const SETTINGS_GROUPS: readonly { key: SettingsGroupKey; heading: string; headingHidden?: boolean }[] = [
  { key: 'account', heading: 'Account', headingHidden: true },
  { key: 'assistant', heading: 'Assistant' },
  { key: 'vault', heading: 'Vault' },
  { key: 'admin', heading: 'Administration' },
  { key: 'about', heading: 'About', headingHidden: true },
];

export type SettingsNavEntry = SettingsPageMeta & { path: string };

export type SettingsNavGroup = {
  key: SettingsGroupKey;
  heading: string;
  headingHidden: boolean;
  entries: SettingsNavEntry[];
};

export type RouteLike = { fullPath: string; options: { staticData?: { settingsPage?: SettingsPageMeta } } };

function normalizePath(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

export function settingsEntries(routes: readonly RouteLike[], isAdmin: boolean): SettingsNavEntry[] {
  const seen = new Set<string>();
  const entries: SettingsNavEntry[] = [];
  for (const route of routes) {
    const meta = route.options.staticData?.settingsPage;
    const path = normalizePath(route.fullPath);
    if (meta === undefined || seen.has(path) || (meta.adminOnly === true && !isAdmin)) continue;
    seen.add(path);
    entries.push({ ...meta, path });
  }
  return entries.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

export function settingsNavGroups(entries: readonly SettingsNavEntry[]): SettingsNavGroup[] {
  return SETTINGS_GROUPS.map((group) => ({
    key: group.key,
    heading: group.heading,
    headingHidden: group.headingHidden === true,
    entries: entries.filter((entry) => entry.group === group.key),
  })).filter((group) => group.entries.length > 0);
}

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

export function searchSettings(entries: readonly SettingsNavEntry[], query: string): SettingsNavEntry[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return entries.filter((entry) => {
    const haystack = normalize([entry.label, ...(entry.keywords ?? [])].join(' '));
    return terms.every((term) => haystack.includes(term));
  });
}

export function activeSettingsEntry(entries: readonly SettingsNavEntry[], pathname: string): SettingsNavEntry | null {
  const path = normalizePath(pathname);
  return (
    entries
      .filter((entry) => path === entry.path || path.startsWith(`${entry.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0] ?? null
  );
}
