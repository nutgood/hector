import { expect, test } from 'bun:test';
import { describeSchedule, nextFire, type ScheduleValidation, validateSchedule } from './schedule';

const TORONTO = 'America/Toronto';

const fireCases: Record<string, { schedule: string; timezone: string; after: Date; expected: Date | null }> = {
  'daily 07:00 UTC fires later the same day': {
    schedule: '0 7 * * *',
    timezone: 'UTC',
    after: new Date('2026-06-01T06:00:00.000Z'),
    expected: new Date('2026-06-01T07:00:00.000Z'),
  },
  'daily 07:00 UTC at the fire time rolls to tomorrow': {
    schedule: '0 7 * * *',
    timezone: 'UTC',
    after: new Date('2026-06-01T07:00:00.000Z'),
    expected: new Date('2026-06-02T07:00:00.000Z'),
  },
  'spring forward in Toronto pulls 07:00 fires 23 hours apart': {
    schedule: '0 7 * * *',
    timezone: TORONTO,
    after: new Date('2026-03-07T12:00:00.000Z'),
    expected: new Date('2026-03-08T11:00:00.000Z'),
  },
  '02:30 in the spring-forward gap fires at 03:00': {
    schedule: '30 2 * * *',
    timezone: TORONTO,
    after: new Date('2026-03-07T07:30:00.000Z'),
    expected: new Date('2026-03-08T07:00:00.000Z'),
  },
  '01:30 in the fall-back hour fires once, on the first pass': {
    schedule: '30 1 * * *',
    timezone: TORONTO,
    after: new Date('2026-10-31T12:00:00.000Z'),
    expected: new Date('2026-11-01T05:30:00.000Z'),
  },
  'after the fall-back repeat, 01:30 fires in EST again': {
    schedule: '30 1 * * *',
    timezone: TORONTO,
    after: new Date('2026-11-01T06:30:00.000Z'),
    expected: new Date('2026-11-02T06:30:00.000Z'),
  },
  'invalid zone yields null': {
    schedule: '0 7 * * *',
    timezone: 'Mars/Olympus',
    after: new Date('2026-06-01T06:00:00.000Z'),
    expected: null,
  },
  'invalid cron yields null': {
    schedule: 'not a cron',
    timezone: 'UTC',
    after: new Date('2026-06-01T06:00:00.000Z'),
    expected: null,
  },
};

for (const [name, tc] of Object.entries(fireCases)) {
  test(`nextFire ${name}`, () => {
    expect(nextFire(tc.schedule, tc.timezone, tc.after)).toEqual(tc.expected);
  });
}

const validationCases: Record<
  string,
  { schedule: string; timezone: string; now?: string; expected: ScheduleValidation }
> = {
  'every minute is rejected': {
    schedule: '* * * * *',
    timezone: 'UTC',
    expected: { ok: false, reason: 'Schedules must not fire more often than every 5 minutes' },
  },
  'every minute between 09:00 and 10:00 is rejected': {
    schedule: '* 9 * * *',
    timezone: TORONTO,
    expected: { ok: false, reason: 'Schedules must not fire more often than every 5 minutes' },
  },
  'a close pair after three spaced fires is rejected': {
    schedule: '0,5,10,11 * * * *',
    timezone: 'UTC',
    now: '2026-03-01T12:30:00Z',
    expected: { ok: false, reason: 'Schedules must not fire more often than every 5 minutes' },
  },
  'a close pair after three spaced fires later in the week is rejected': {
    schedule: '0,20,40,41 9 * * 5',
    timezone: TORONTO,
    expected: { ok: false, reason: 'Schedules must not fire more often than every 5 minutes' },
  },
  'every 5 minutes is accepted': {
    schedule: '*/5 * * * *',
    timezone: 'UTC',
    expected: { ok: true },
  },
  'every 10 minutes is accepted': {
    schedule: '*/10 * * * *',
    timezone: TORONTO,
    expected: { ok: true },
  },
  'daily is accepted': {
    schedule: '30 7 * * *',
    timezone: TORONTO,
    expected: { ok: true },
  },
  'garbage is rejected': {
    schedule: 'lunchtime',
    timezone: 'UTC',
    expected: { ok: false, reason: 'Invalid cron expression' },
  },
  'out-of-range values are rejected': {
    schedule: '99 99 * * *',
    timezone: 'UTC',
    expected: { ok: false, reason: 'Invalid cron expression' },
  },
  'invalid zone is rejected': {
    schedule: '30 7 * * *',
    timezone: 'Mars/Olympus',
    expected: { ok: false, reason: 'Invalid timezone' },
  },
};

for (const [name, tc] of Object.entries(validationCases)) {
  test(`validateSchedule rejects or accepts: ${name}`, () => {
    expect(validateSchedule(tc.schedule, tc.timezone, new Date(tc.now ?? '2026-03-01T12:00:00Z'))).toEqual(tc.expected);
  });
}

const describeCases: Record<string, { schedule: string; timezone: string; expected: string }> = {
  'daily at HH:MM': {
    schedule: '0 7 * * *',
    timezone: 'UTC',
    expected: 'Every day at 07:00 (UTC)',
  },
  'daily with minutes': {
    schedule: '30 7 * * *',
    timezone: TORONTO,
    expected: 'Every day at 07:30 (America/Toronto)',
  },
  'weekdays by numeric range': {
    schedule: '30 7 * * 1-5',
    timezone: TORONTO,
    expected: 'Every weekday at 07:30 (America/Toronto)',
  },
  'weekdays by name range': {
    schedule: '30 7 * * MON-FRI',
    timezone: TORONTO,
    expected: 'Every weekday at 07:30 (America/Toronto)',
  },
  'specific weekday by number': {
    schedule: '30 7 * * 3',
    timezone: TORONTO,
    expected: 'Every Wednesday at 07:30 (America/Toronto)',
  },
  'specific weekday by name': {
    schedule: '30 7 * * WED',
    timezone: TORONTO,
    expected: 'Every Wednesday at 07:30 (America/Toronto)',
  },
  'every 6 hours at :15': {
    schedule: '15 */6 * * *',
    timezone: 'UTC',
    expected: 'Every 6 hours at :15 (UTC)',
  },
  'every 2 hours on the hour': {
    schedule: '0 */2 * * *',
    timezone: 'UTC',
    expected: 'Every 2 hours at :00 (UTC)',
  },
  'hourly at :45': {
    schedule: '45 * * * *',
    timezone: 'UTC',
    expected: 'Every hour at :45 (UTC)',
  },
  'six-part expression falls back': {
    schedule: '0 30 7 * * *',
    timezone: TORONTO,
    expected: '0 30 7 * * * (America/Toronto)',
  },
  'day-of-month schedule falls back': {
    schedule: '15 9 1 * *',
    timezone: 'UTC',
    expected: '15 9 1 * * (UTC)',
  },
  'weekday list falls back': {
    schedule: '0 7 * * 1,3,5',
    timezone: 'UTC',
    expected: '0 7 * * 1,3,5 (UTC)',
  },
};

for (const [name, tc] of Object.entries(describeCases)) {
  test(`describeSchedule ${name}`, () => {
    expect(describeSchedule(tc.schedule, tc.timezone)).toBe(tc.expected);
  });
}
