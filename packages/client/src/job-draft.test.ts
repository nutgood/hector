import { describe, expect, test } from 'bun:test';
import {
  blankJobDraft,
  cronOfTimeSchedule,
  draftField,
  type JobDraft,
  jobDraftProblems,
  jobDraftRequest,
  REPEAT_CHOICES,
  scheduleModeOf,
  schedulePreview,
  timeScheduleOf,
  watchPreview,
} from './job-draft';

const cron: JobDraft = {
  ...blankJobDraft('America/Toronto'),
  title: ' Morning brief ',
  prompt: ' Summarise my day ',
};

const watch: JobDraft = {
  ...blankJobDraft('America/Toronto'),
  kind: 'watch',
  title: 'Tickets',
  url: 'https://tickets.example.com/tour',
  condition: 'Montreal on sale',
  every: '30',
};

describe('jobDraftProblems', () => {
  const cases: Record<string, [JobDraft, string[]]> = {
    'valid cron': [cron, []],
    'valid watch': [watch, []],
    'blank cron': [{ ...blankJobDraft('UTC'), schedule: ' ' }, ['title', 'prompt', 'schedule']],
    'blank watch': [
      { ...blankJobDraft('UTC'), kind: 'watch', every: '' },
      ['title', 'url', 'condition', 'everyMinutes'],
    ],
    'watch too often': [{ ...watch, every: '5' }, ['everyMinutes']],
  };
  for (const [name, [draft, fields]] of Object.entries(cases)) {
    test(name, () => expect(Object.keys(jobDraftProblems(draft)).sort()).toEqual([...fields].sort()));
  }
});

describe('jobDraftRequest', () => {
  test('cron trims and keeps the timezone', () => {
    expect(jobDraftRequest(cron)).toEqual({
      kind: 'cron',
      title: 'Morning brief',
      prompt: 'Summarise my day',
      schedule: '0 7 * * 1-5',
      timezone: 'America/Toronto',
      silent: false,
      enabled: true,
    });
  });

  test('cron without a timezone lets the server pick', () => {
    expect(jobDraftRequest({ ...cron, timezone: ' ' })).not.toHaveProperty('timezone');
  });

  test('watch parses the interval', () => {
    expect(jobDraftRequest(watch)).toMatchObject({ kind: 'watch', everyMinutes: 30, url: watch.url });
  });
});

describe('previews', () => {
  test('schedule preview names the timezone', () => {
    expect(schedulePreview(cron, 'UTC')).toBe('Weekdays at 07:00 · America/Toronto');
    expect(schedulePreview({ ...cron, timezone: '' }, 'UTC')).toBe('Weekdays at 07:00 · UTC');
  });

  test('watch preview', () => {
    expect(watchPreview(watch)).toBe('every 30 min · tickets.example.com');
    expect(watchPreview({ ...watch, url: '' })).toBe('every 30 min');
    expect(watchPreview({ ...watch, every: 'x' })).toBe('Whole minutes, at least 15');
  });

  test('every maps to the server field name', () => {
    expect(draftField('every')).toBe('everyMinutes');
    expect(draftField('title')).toBe('title');
  });
});

describe('timeScheduleOf', () => {
  const cases: Record<string, { schedule: string; expected: { time: string; repeat: string } | null }> = {
    weekdays: { schedule: '0 7 * * 1-5', expected: { time: '07:00', repeat: 'Weekdays' } },
    'weekdays by name': { schedule: '30 7 * * MON-FRI', expected: { time: '07:30', repeat: 'Weekdays' } },
    'every day': { schedule: ' 5  18 * * * ', expected: { time: '18:05', repeat: 'Every day' } },
    weekends: { schedule: '0 10 * * 6,0', expected: { time: '10:00', repeat: 'Weekends' } },
    'one day': { schedule: '0 9 * * 1', expected: { time: '09:00', repeat: 'Mondays' } },
    'sunday as seven': { schedule: '0 9 * * 7', expected: { time: '09:00', repeat: 'Sundays' } },
    'several days stay custom': { schedule: '0 9 * * 1,3', expected: null },
    'several hours stay custom': { schedule: '0 8,18 * * *', expected: null },
    hourly: { schedule: '0 * * * *', expected: null },
    'out of range': { schedule: '0 25 * * *', expected: null },
  };
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => {
      const found = timeScheduleOf(tc.schedule);
      expect(found === null ? null : { time: found.time, repeat: found.repeat.label }).toEqual(tc.expected);
    });
  }
});

test('cronOfTimeSchedule round-trips every repeat choice', () => {
  for (const repeat of REPEAT_CHOICES) {
    const cron = cronOfTimeSchedule('06:45', repeat);
    expect(timeScheduleOf(cron)).toEqual({ time: '06:45', repeat });
  }
  expect(cronOfTimeSchedule('07:00', REPEAT_CHOICES[1] ?? { key: '', label: '', field: '' })).toBe('0 7 * * 1-5');
});

test('scheduleModeOf picks the simplest editor', () => {
  expect(scheduleModeOf('0 7 * * 1-5')).toBe('time');
  expect(scheduleModeOf('0  * * * *')).toBe('hourly');
  expect(scheduleModeOf('*/30 * * * *')).toBe('custom');
});
