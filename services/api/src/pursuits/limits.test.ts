import { expect, test } from 'bun:test';
import { canQueue, MAX_QUEUED_OR_RUNNING, type QueueDecision, type QueueInput, startOfLocalDay } from './limits';

const base: QueueInput = {
  settings: { enabled: true, perDay: 3 },
  instance: { pursuitsPaused: false },
  queuedOrRunning: 0,
  startedToday: 0,
  depth: 0,
};

const queueCases: Record<string, { input: Partial<QueueInput>; expected: QueueDecision }> = {
  'a fresh user can queue': { input: {}, expected: { ok: true } },
  'disabled for the user': {
    input: { settings: { enabled: false, perDay: 3 } },
    expected: { ok: false, reason: 'disabled' },
  },
  'paused by the admin': { input: { instance: { pursuitsPaused: true } }, expected: { ok: false, reason: 'paused' } },
  'disabled wins over paused': {
    input: { settings: { enabled: false, perDay: 3 }, instance: { pursuitsPaused: true } },
    expected: { ok: false, reason: 'disabled' },
  },
  'one below the queue cap': { input: { queuedOrRunning: MAX_QUEUED_OR_RUNNING - 1 }, expected: { ok: true } },
  'at the queue cap': {
    input: { queuedOrRunning: MAX_QUEUED_OR_RUNNING },
    expected: { ok: false, reason: 'queue_full' },
  },
  'one below the daily cap': { input: { startedToday: 2 }, expected: { ok: true } },
  'at the daily cap': { input: { startedToday: 3 }, expected: { ok: false, reason: 'daily_limit' } },
  'a raised daily cap': { input: { settings: { enabled: true, perDay: 10 }, startedToday: 9 }, expected: { ok: true } },
  'a follow-up at depth 2': { input: { depth: 2 }, expected: { ok: true } },
  'a follow-up at depth 3': { input: { depth: 3 }, expected: { ok: false, reason: 'too_deep' } },
};

for (const [name, tc] of Object.entries(queueCases)) {
  test(`canQueue: ${name}`, () => {
    expect(canQueue({ ...base, ...tc.input })).toEqual(tc.expected);
  });
}

const dayCases: Record<string, { now: string; timezone: string; start: string }> = {
  'UTC midday': { now: '2026-03-07T12:00:00Z', timezone: 'UTC', start: '2026-03-07T00:00:00.000Z' },
  'UTC exactly at midnight': { now: '2026-03-07T00:00:00Z', timezone: 'UTC', start: '2026-03-07T00:00:00.000Z' },
  'west of UTC, local date behind': {
    now: '2026-03-07T03:00:00Z',
    timezone: 'America/Los_Angeles',
    start: '2026-03-06T08:00:00.000Z',
  },
  'east of UTC, local date ahead': {
    now: '2026-03-07T20:00:00Z',
    timezone: 'Asia/Tokyo',
    start: '2026-03-07T15:00:00.000Z',
  },
  'New York spring-forward day starts on standard time': {
    now: '2026-03-08T15:00:00Z',
    timezone: 'America/New_York',
    start: '2026-03-08T05:00:00.000Z',
  },
  'New York day after spring-forward starts on daylight time': {
    now: '2026-03-09T15:00:00Z',
    timezone: 'America/New_York',
    start: '2026-03-09T04:00:00.000Z',
  },
  'New York fall-back day starts on daylight time': {
    now: '2026-11-01T15:00:00Z',
    timezone: 'America/New_York',
    start: '2026-11-01T04:00:00.000Z',
  },
  'London spring-forward day': {
    now: '2026-03-29T12:00:00Z',
    timezone: 'Europe/London',
    start: '2026-03-29T00:00:00.000Z',
  },
  'Santiago skips midnight, the day starts at 01:00': {
    now: '2026-09-06T12:00:00Z',
    timezone: 'America/Santiago',
    start: '2026-09-06T04:00:00.000Z',
  },
  'Santiago repeats the last hour of the previous day': {
    now: '2026-04-05T12:00:00Z',
    timezone: 'America/Santiago',
    start: '2026-04-05T04:00:00.000Z',
  },
  'Santiago during the repeated hour is still the previous day': {
    now: '2026-04-05T03:30:00Z',
    timezone: 'America/Santiago',
    start: '2026-04-04T03:00:00.000Z',
  },
};

for (const [name, tc] of Object.entries(dayCases)) {
  test(`startOfLocalDay: ${name}`, () => {
    expect(startOfLocalDay(new Date(tc.now), tc.timezone).toISOString()).toBe(tc.start);
  });
}
