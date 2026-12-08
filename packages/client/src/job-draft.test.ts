import { describe, expect, test } from 'bun:test';
import {
  blankJobDraft,
  draftField,
  type JobDraft,
  jobDraftProblems,
  jobDraftRequest,
  schedulePreview,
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
