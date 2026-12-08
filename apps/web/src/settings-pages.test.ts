import { expect, test } from 'bun:test';
import { BotIcon, CalendarClockIcon, InfoIcon, Settings2Icon, UsersIcon } from 'lucide-react';
import {
  activeSettingsEntry,
  type RouteLike,
  type SettingsPageMeta,
  searchSettings,
  settingsEntries,
  settingsNavGroups,
} from './settings-pages';

function route(fullPath: string, settingsPage?: SettingsPageMeta): RouteLike {
  return { fullPath, options: { staticData: settingsPage === undefined ? {} : { settingsPage } } };
}

const routes: RouteLike[] = [
  route('/settings'),
  route('/settings/about', { label: 'About', icon: InfoIcon, group: 'about', order: 900 }),
  route('/settings/users', { label: 'Users', icon: UsersIcon, group: 'admin', order: 500, adminOnly: true }),
  route('/settings/general', {
    label: 'General',
    icon: Settings2Icon,
    group: 'account',
    order: 10,
    keywords: ['theme'],
  }),
  route('/settings/models', { label: 'Models', icon: BotIcon, group: 'assistant', order: 100 }),
  route('/settings/jobs/', { label: 'Jobs', icon: CalendarClockIcon, group: 'assistant', order: 140 }),
];

test('settingsEntries keeps annotated routes in order and hides admin pages from members', () => {
  expect(settingsEntries(routes, false).map((entry) => entry.path)).toEqual([
    '/settings/general',
    '/settings/models',
    '/settings/jobs',
    '/settings/about',
  ]);
  expect(settingsEntries(routes, true).map((entry) => entry.path)).toContain('/settings/users');
});

test('settingsNavGroups groups entries and drops empty groups', () => {
  const groups = settingsNavGroups(settingsEntries(routes, false));
  expect(groups.map((group) => [group.key, group.entries.length, group.headingHidden])).toEqual([
    ['account', 1, true],
    ['assistant', 2, false],
    ['about', 1, true],
  ]);
});

test('searchSettings matches labels and keywords, ignoring case and accents', () => {
  const entries = settingsEntries(routes, true);
  expect(searchSettings(entries, 'THÈME').map((entry) => entry.label)).toEqual(['General']);
  expect(searchSettings(entries, 'us')).toHaveLength(1);
  expect(searchSettings(entries, '  ')).toEqual([]);
});

test('activeSettingsEntry picks the deepest matching page', () => {
  const entries = settingsEntries(routes, true);
  expect(activeSettingsEntry(entries, '/settings/jobs/abc')?.label).toBe('Jobs');
  expect(activeSettingsEntry(entries, '/settings/unknown')).toBeNull();
});
