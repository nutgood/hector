import { NotificationSettings, type NotificationSettingsInput } from '@hector/protocol';

export const defaultNotificationSettings: NotificationSettings = {
  timezone: 'UTC',
  quietHours: { start: '22:00', end: '07:00' },
  digestTimes: ['08:00', '18:00'],
  pushBudget: 3,
  heartbeatHours: 6,
};

const StoredNotificationSettings = NotificationSettings.partial();

export function notificationSettingsFrom(userSettings: Record<string, unknown>): NotificationSettings {
  const stored = StoredNotificationSettings.safeParse(userSettings.notifications);
  return { ...defaultNotificationSettings, ...(stored.success ? stored.data : {}) };
}

export function mergeNotificationSettings(
  current: NotificationSettings,
  input: NotificationSettingsInput,
): NotificationSettings {
  const changes = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
  return NotificationSettings.parse({ ...current, ...changes });
}
