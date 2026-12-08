import type { JobCreate } from '@hector/protocol';
import {
  describeCron,
  everyText,
  hostOf,
  MIN_WATCH_MINUTES,
  parseEveryMinutes,
  SCHEDULE_PRESETS,
} from './schedule-format';

export type JobDraftKind = JobCreate['kind'];

export interface JobDraft {
  kind: JobDraftKind;
  title: string;
  prompt: string;
  schedule: string;
  timezone: string;
  url: string;
  condition: string;
  every: string;
}

export const JOB_KIND_NOTES: Record<JobDraftKind, string> = {
  cron: 'Runs a prompt on a schedule and posts the answer to your inbox.',
  watch: 'Checks a page and posts to your inbox when your condition holds.',
};

const DEFAULT_SCHEDULE = SCHEDULE_PRESETS[0]?.schedule ?? '0 7 * * 1-5';

export function blankJobDraft(timezone: string): JobDraft {
  return {
    kind: 'cron',
    title: '',
    prompt: '',
    schedule: DEFAULT_SCHEDULE,
    timezone,
    url: '',
    condition: '',
    every: '60',
  };
}

export function draftField(key: keyof JobDraft): string {
  return key === 'every' ? 'everyMinutes' : key;
}

export function jobDraftProblems(draft: JobDraft): Record<string, string> {
  const problems: Record<string, string> = {};
  if (draft.title.trim().length === 0) {
    problems.title = 'Give the job a title';
  }
  if (draft.kind === 'cron') {
    if (draft.prompt.trim().length === 0) {
      problems.prompt = 'Say what Hector should do';
    }
    if (draft.schedule.trim().length === 0) {
      problems.schedule = 'Pick a preset or enter a cron expression';
    }
    return problems;
  }
  if (draft.url.trim().length === 0) {
    problems.url = 'Enter the page to watch';
  }
  if (draft.condition.trim().length === 0) {
    problems.condition = 'Say what Hector should look for';
  }
  const every = parseEveryMinutes(draft.every);
  if (every === null || every < MIN_WATCH_MINUTES) {
    problems.everyMinutes = `At least ${MIN_WATCH_MINUTES} minutes`;
  }
  return problems;
}

export function jobDraftRequest(draft: JobDraft): JobCreate {
  if (draft.kind === 'cron') {
    const timezone = draft.timezone.trim();
    return {
      kind: 'cron',
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      schedule: draft.schedule.trim(),
      ...(timezone.length > 0 ? { timezone } : {}),
      silent: false,
      enabled: true,
    };
  }
  return {
    kind: 'watch',
    title: draft.title.trim(),
    url: draft.url.trim(),
    condition: draft.condition.trim(),
    everyMinutes: parseEveryMinutes(draft.every) ?? MIN_WATCH_MINUTES,
    silent: false,
    enabled: true,
  };
}

export type ScheduleMode = 'time' | 'hourly' | 'custom';

export const HOURLY_SCHEDULE = '0 * * * *';

export interface RepeatChoice {
  key: string;
  label: string;
  field: string;
}

const WEEKDAY_LABELS: [string, string][] = [
  ['1', 'Mondays'],
  ['2', 'Tuesdays'],
  ['3', 'Wednesdays'],
  ['4', 'Thursdays'],
  ['5', 'Fridays'],
  ['6', 'Saturdays'],
  ['0', 'Sundays'],
];

export const REPEAT_CHOICES: RepeatChoice[] = [
  { key: 'daily', label: 'Every day', field: '*' },
  { key: 'weekdays', label: 'Weekdays', field: '1-5' },
  { key: 'weekends', label: 'Weekends', field: '0,6' },
  ...WEEKDAY_LABELS.map(([day, label]) => ({ key: day, label, field: day })),
];

const FIELD_ALIASES: Record<string, string> = { 'mon-fri': '1-5', '6,0': '0,6', '7': '0' };

export interface TimeSchedule {
  time: string;
  repeat: RepeatChoice;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function timeScheduleOf(schedule: string): TimeSchedule | null {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(schedule.trim().split(/\s+/).join(' '));
  if (match === null) return null;
  const minute = Number(match[1]);
  const hour = Number(match[2]);
  if (minute > 59 || hour > 23) return null;
  const raw = (match[3] ?? '').toLowerCase();
  const field = FIELD_ALIASES[raw] ?? raw;
  const repeat = REPEAT_CHOICES.find((choice) => choice.field === field);
  return repeat === undefined ? null : { time: `${pad(hour)}:${pad(minute)}`, repeat };
}

export function cronOfTimeSchedule(time: string, repeat: RepeatChoice): string {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return `${minute} ${hour} * * ${repeat.field}`;
}

export function scheduleModeOf(schedule: string): ScheduleMode {
  if (timeScheduleOf(schedule) !== null) return 'time';
  return schedule.trim().split(/\s+/).join(' ') === HOURLY_SCHEDULE ? 'hourly' : 'custom';
}

export function schedulePreview(draft: JobDraft, fallbackTimezone: string): string {
  return `${describeCron(draft.schedule)} · ${draft.timezone.trim() || fallbackTimezone}`;
}

export function watchPreview(draft: JobDraft): string {
  const every = parseEveryMinutes(draft.every);
  if (every === null) {
    return `Whole minutes, at least ${MIN_WATCH_MINUTES}`;
  }
  const url = draft.url.trim();
  return url.length > 0 ? `${everyText(every)} · ${hostOf(url)}` : everyText(every);
}
