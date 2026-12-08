import { describe, expect, test } from 'bun:test';
import type { NotificationSettings } from '@hector/protocol';
import {
  addDigestTime,
  base64UrlToBytes,
  cleanDraft,
  draftProblem,
  isTimezone,
  normalizeClock,
  sameSettings,
  startingTimezone,
  stepHeartbeat,
} from './notification-format';

const settings: NotificationSettings = {
  timezone: 'America/Toronto',
  quietHours: { start: '22:00', end: '07:00' },
  digestTimes: ['08:00', '18:00'],
  pushBudget: 3,
  heartbeatHours: 6,
};

describe('startingTimezone', () => {
  test('an unset (UTC) timezone starts from the device', () => {
    expect(startingTimezone('UTC', 'Europe/Paris')).toEqual({ timezone: 'Europe/Paris', detected: true });
  });
  test('a saved timezone wins', () => {
    expect(startingTimezone('America/Toronto', 'Europe/Paris')).toEqual({
      timezone: 'America/Toronto',
      detected: false,
    });
  });
  test('a UTC device keeps UTC', () => {
    expect(startingTimezone('UTC', 'UTC')).toEqual({ timezone: 'UTC', detected: false });
  });
});

test('isTimezone accepts IANA names only', () => {
  expect(isTimezone('America/Toronto')).toBe(true);
  expect(isTimezone('Mars/Olympus')).toBe(false);
  expect(isTimezone(' ')).toBe(false);
});

describe('normalizeClock', () => {
  const cases: Record<string, string | null> = {
    '8:00': '08:00',
    '08:00': '08:00',
    '0730': '07:30',
    '23:59': '23:59',
    '24:00': null,
    '7:60': null,
    '7pm': null,
  };
  for (const [input, expected] of Object.entries(cases)) {
    test(input, () => expect(normalizeClock(input)).toBe(expected));
  }
});

describe('addDigestTime', () => {
  const cases: Record<string, { times: string[]; input: string; expected: string[]; error: boolean }> = {
    'adds and sorts': { times: ['18:00'], input: '8:00', expected: ['08:00', '18:00'], error: false },
    'rejects a duplicate': { times: ['08:00'], input: '08:00', expected: ['08:00'], error: true },
    'rejects garbage': { times: [], input: 'noon', expected: [], error: true },
    'caps at six': {
      times: ['01:00', '02:00', '03:00', '04:00', '05:00', '06:00'],
      input: '07:00',
      expected: ['01:00', '02:00', '03:00', '04:00', '05:00', '06:00'],
      error: true,
    },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => {
      const result = addDigestTime(tc.times, tc.input);
      expect(result.times).toEqual(tc.expected);
      expect(result.error !== null).toBe(tc.error);
    });
  }
});

test('stepHeartbeat walks the steps and stops at the ends', () => {
  expect(stepHeartbeat(6, 1)).toBe(8);
  expect(stepHeartbeat(6, -1)).toBe(4);
  expect(stepHeartbeat(5, 1)).toBe(6);
  expect(stepHeartbeat(0, -1)).toBe(0);
  expect(stepHeartbeat(48, 1)).toBe(48);
});

test('sameSettings compares every field', () => {
  expect(sameSettings(settings, { ...settings, digestTimes: ['08:00', '18:00'] })).toBe(true);
  expect(sameSettings(settings, { ...settings, quietHours: null })).toBe(false);
  expect(sameSettings(settings, { ...settings, quietHours: { start: '23:00', end: '07:00' } })).toBe(false);
  expect(sameSettings(settings, { ...settings, pushBudget: 4 })).toBe(false);
});

test('draftProblem and cleanDraft', () => {
  expect(draftProblem(settings)).toBeNull();
  expect(draftProblem({ ...settings, timezone: 'Nowhere/Land' })).toBe('timezone');
  expect(draftProblem({ ...settings, quietHours: { start: '25:00', end: '07:00' } })).toBe('quietHours');
  expect(cleanDraft({ ...settings, timezone: ' UTC ', quietHours: { start: '7:00', end: '0800' } })).toEqual({
    ...settings,
    timezone: 'UTC',
    quietHours: { start: '07:00', end: '08:00' },
  });
});

test('base64UrlToBytes decodes an unpadded url-safe key', () => {
  expect([...base64UrlToBytes('AQID_w')]).toEqual([1, 2, 3, 255]);
});
