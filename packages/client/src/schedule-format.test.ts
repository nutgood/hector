import { describe, expect, test } from 'bun:test';
import type { Job } from '@hector/protocol';
import {
  describeCron,
  everyText,
  hostOf,
  jobDetail,
  jobSummary,
  nextRunText,
  parseEveryMinutes,
  presetFor,
  SCHEDULE_PRESETS,
  scheduleLine,
  sortJobs,
  whenText,
  zoneCity,
  zonedWhenText,
} from './schedule-format';

describe('describeCron', () => {
  const cases: Record<string, string> = {
    '0 7 * * 1-5': 'Weekdays at 07:00',
    '30 7 * * MON-FRI': 'Weekdays at 07:30',
    '0 8 * * *': 'Every day at 08:00',
    '0 8,18 * * *': 'Every day at 08:00 and 18:00',
    '0 6,12,18 * * *': 'Every day at 06:00, 12:00 and 18:00',
    '0 9 * * 1': 'Mondays at 09:00',
    '0 9 * * sun': 'Sundays at 09:00',
    '0 9 * * 7': 'Sundays at 09:00',
    '0 10 * * 0,6': 'Weekends at 10:00',
    '0 9 * * 1,3,5': 'Mon, Wed, Fri at 09:00',
    '0 * * * *': 'Every hour, on the hour',
    '15 * * * *': 'Every hour at :15',
    '0 */2 * * *': 'Every 2 hours at :00',
    '0 */4 * * 1-5': 'Every 4 hours at :00, weekdays',
    '*/30 * * * *': 'Every 30 minutes',
    '0 9 1 * *': 'Monthly on the 1st at 09:00',
    '0 9 22 * *': 'Monthly on the 22nd at 09:00',
    '0 9 13 * *': 'Monthly on the 13th at 09:00',
    '  0   7 * *   1-5 ': 'Weekdays at 07:00',
    '0 9 1 1 *': '0 9 1 1 *',
    '0 9 1 * 1': '0 9 1 * 1',
    '0 25 * * *': '0 25 * * *',
    '0 9-17 * * *': '0 9-17 * * *',
    '@daily': '@daily',
    'not a schedule': 'not a schedule',
  };
  for (const [expression, expected] of Object.entries(cases)) {
    test(`${expression.trim()} → ${expected}`, () => expect(describeCron(expression)).toBe(expected));
  }

  test('every preset has a readable preview', () => {
    for (const preset of SCHEDULE_PRESETS) {
      expect(describeCron(preset.schedule)).not.toBe(preset.schedule);
    }
  });
});

test('presetFor matches a preset regardless of spacing', () => {
  expect(presetFor(' 0  7 * * 1-5')?.key).toBe('weekdays');
  expect(presetFor('0 7 * * *')).toBeNull();
});

const base: Job = {
  id: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b60',
  kind: 'cron',
  title: 'Morning brief',
  prompt: 'Summarise my day',
  schedule: '0 7 * * 1-5',
  timezone: 'America/Toronto',
  url: null,
  condition: null,
  everyMinutes: null,
  silent: false,
  enabled: true,
  nextRunAt: null,
  lastRunAt: null,
  runningSince: null,
  createdAt: '2026-12-07T10:00:00.000Z',
};

describe('scheduleLine', () => {
  const cases: Record<string, { job: Job; expected: string }> = {
    cron: { job: base, expected: '0 7 * * 1-5 · America/Toronto' },
    watch: {
      job: { ...base, kind: 'watch', schedule: null, url: 'https://shop.example.com/deals?x=1', everyMinutes: 30 },
      expected: 'every 30 min · shop.example.com',
    },
    'hourly watch': {
      job: { ...base, kind: 'watch', schedule: null, url: 'https://example.com', everyMinutes: 120 },
      expected: 'every 2 h · example.com',
    },
    heartbeat: {
      job: { ...base, kind: 'heartbeat', schedule: null, everyMinutes: 360 },
      expected: 'every 6 h · managed in Notifications',
    },
    'heartbeat off': {
      job: { ...base, kind: 'heartbeat', schedule: null, everyMinutes: null, enabled: false },
      expected: 'off · managed in Notifications',
    },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(scheduleLine(tc.job)).toBe(tc.expected));
  }
});

test('everyText and hostOf', () => {
  expect(everyText(15)).toBe('every 15 min');
  expect(everyText(90)).toBe('every 90 min');
  expect(everyText(1440)).toBe('every 24 h');
  expect(hostOf('not a url')).toBe('not a url');
});

describe('whenText', () => {
  const now = new Date(2026, 11, 7, 14, 0);
  const cases: Record<string, { at: Date; expected: string }> = {
    today: { at: new Date(2026, 11, 7, 18, 5), expected: 'today 18:05' },
    tomorrow: { at: new Date(2026, 11, 8, 7, 0), expected: 'tomorrow 07:00' },
    'this week': { at: new Date(2026, 11, 10, 9, 0), expected: 'Thu 09:00' },
    later: { at: new Date(2026, 11, 21, 9, 0), expected: 'Dec 21 09:00' },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(whenText(tc.at.toISOString(), now)).toBe(tc.expected));
  }
});

describe('whenText in a zone', () => {
  const now = new Date('2026-12-07T19:00:00Z');
  const cases: Record<string, { at: string; zone: string; expected: string }> = {
    'today in New York': { at: '2026-12-07T20:30:00Z', zone: 'America/New_York', expected: 'today 15:30' },
    'already tomorrow in Paris': { at: '2026-12-07T23:30:00Z', zone: 'Europe/Paris', expected: 'tomorrow 00:30' },
    'later in Tokyo': { at: '2026-12-21T00:00:00Z', zone: 'Asia/Tokyo', expected: 'Dec 21 09:00' },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(whenText(tc.at, now, tc.zone)).toBe(tc.expected));
  }
});

describe('zonedWhenText', () => {
  const now = new Date('2026-12-07T19:00:00Z');
  const cases: Record<string, { at: string; zone: string; local: string; expected: string }> = {
    'same zone': {
      at: '2026-12-08T06:00:00Z',
      zone: 'Europe/Paris',
      local: 'Europe/Paris',
      expected: 'tomorrow 07:00',
    },
    'same wall clock': {
      at: '2026-12-08T06:00:00Z',
      zone: 'Europe/Paris',
      local: 'Europe/Berlin',
      expected: 'tomorrow 07:00',
    },
    'same day elsewhere': {
      at: '2026-12-08T06:00:00Z',
      zone: 'Europe/Paris',
      local: 'America/New_York',
      expected: 'tomorrow 07:00 Paris · 01:00 your time',
    },
    'different day elsewhere': {
      at: '2026-12-08T02:00:00Z',
      zone: 'Europe/Paris',
      local: 'America/New_York',
      expected: 'tomorrow 03:00 Paris · today 21:00 your time',
    },
    'later this week': {
      at: '2026-12-13T08:00:00Z',
      zone: 'Europe/Paris',
      local: 'America/New_York',
      expected: 'Sun 09:00 Paris · 03:00 your time',
    },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(zonedWhenText(tc.at, now, tc.zone, tc.local)).toBe(tc.expected));
  }
});

test('zoneCity names the city of an IANA zone', () => {
  expect(zoneCity('Europe/Paris')).toBe('Paris');
  expect(zoneCity('America/New_York')).toBe('New York');
  expect(zoneCity('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
  expect(zoneCity('UTC')).toBe('UTC');
});

describe('nextRunText', () => {
  const now = new Date('2026-12-07T19:00:00Z');
  const toronto = 'America/Toronto';
  const cases: Record<string, { job: Job; local?: string; expected: string }> = {
    scheduled: { job: { ...base, nextRunAt: '2026-12-08T12:00:00Z' }, expected: 'next tomorrow 07:00' },
    'scheduled in another zone': {
      job: { ...base, timezone: 'Europe/Paris', nextRunAt: '2026-12-08T06:00:00Z' },
      local: 'America/New_York',
      expected: 'next tomorrow 07:00 Paris · 01:00 your time',
    },
    'watch in local time': {
      job: { ...base, kind: 'watch', nextRunAt: '2026-12-07T20:30:00Z' },
      local: 'America/New_York',
      expected: 'next today 15:30',
    },
    due: { job: { ...base, nextRunAt: '2026-12-07T18:00:00Z' }, expected: 'due now' },
    running: { job: { ...base, runningSince: now.toISOString() }, expected: 'running now' },
    paused: { job: { ...base, enabled: false }, expected: 'paused' },
    'heartbeat off': { job: { ...base, kind: 'heartbeat', enabled: false }, expected: 'off' },
    unscheduled: { job: base, expected: 'not scheduled' },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(nextRunText(tc.job, now, tc.local ?? toronto)).toBe(tc.expected));
  }
});

test('sortJobs puts the heartbeat first, then oldest first', () => {
  const older = { ...base, id: 'a', createdAt: '2026-12-01T00:00:00.000Z' };
  const newer = { ...base, id: 'b', createdAt: '2026-12-05T00:00:00.000Z' };
  const heartbeat = { ...base, id: 'h', kind: 'heartbeat' as const, createdAt: '2026-12-06T00:00:00.000Z' };
  expect(sortJobs([newer, heartbeat, older]).map((job) => job.id)).toEqual(['h', 'a', 'b']);
});

test('parseEveryMinutes accepts whole numbers only', () => {
  expect(parseEveryMinutes(' 30 ')).toBe(30);
  expect(parseEveryMinutes('1.5')).toBeNull();
  expect(parseEveryMinutes('')).toBeNull();
});

test('jobDetail pairs the preview with the next run', () => {
  const now = new Date('2026-12-07T19:00:00Z');
  const nextRunAt = '2026-12-08T12:00:00Z';
  const zone = 'America/Toronto';
  expect(jobDetail({ ...base, nextRunAt }, now, zone)).toBe('Weekdays at 07:00 · next tomorrow 07:00');
  expect(jobDetail({ ...base, kind: 'watch', condition: 'Tickets are on sale', enabled: false }, now, zone)).toBe(
    'when “Tickets are on sale” · paused',
  );
  expect(jobDetail({ ...base, kind: 'heartbeat', nextRunAt }, now, zone)).toBe('next tomorrow 07:00');
});

describe('jobSummary', () => {
  const now = new Date('2026-12-07T19:00:00Z');
  const zone = 'America/Toronto';
  const cases: Record<string, { job: Job; expected: string }> = {
    'a weekday prompt drops the repeated time': {
      job: { ...base, nextRunAt: '2026-12-08T12:00:00Z' },
      expected: 'Weekdays at 07:00 · next tomorrow',
    },
    'a prompt in another zone keeps both clocks': {
      job: { ...base, timezone: 'Europe/Paris', nextRunAt: '2026-12-08T06:00:00Z' },
      expected: 'Weekdays at 07:00 · next tomorrow 07:00 Paris · 01:00 your time',
    },
    'a paused prompt': { job: { ...base, enabled: false }, expected: 'Weekdays at 07:00 · paused' },
    'a watch names the page and pace': {
      job: {
        ...base,
        kind: 'watch',
        url: 'https://www.tickets.example.com/tour',
        everyMinutes: 60,
        nextRunAt: '2026-12-07T20:30:00Z',
      },
      expected: 'Checks tickets.example.com hourly · next today 15:30',
    },
    'the heartbeat': {
      job: { ...base, kind: 'heartbeat', everyMinutes: 240, nextRunAt: '2026-12-07T20:30:00Z' },
      expected: 'Every 4 h · next today 15:30',
    },
    'a heartbeat that is off': { job: { ...base, kind: 'heartbeat', enabled: false }, expected: 'Off' },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => expect(jobSummary(tc.job, now, zone)).toBe(tc.expected));
  }
});
