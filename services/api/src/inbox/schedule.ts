import { Cron } from 'croner';

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const FREQUENCY_HORIZON_MS = 8 * 24 * 60 * 60 * 1000;
const MAX_CHECKED_FIRES = 3000;
const TOO_OFTEN = 'Schedules must not fire more often than every 5 minutes';

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const WEEKDAY_NUMBER_BY_ABBREVIATION = new Map([
  ['sun', 0],
  ['mon', 1],
  ['tue', 2],
  ['wed', 3],
  ['thu', 4],
  ['fri', 5],
  ['sat', 6],
]);

export type ScheduleValidation = { ok: true } | { ok: false; reason: string };

export function nextFire(schedule: string, timezone: string, after: Date): Date | null {
  if (!isValidTimezone(timezone)) {
    return null;
  }
  const job = createJob(schedule, timezone);
  return job === null ? null : job.nextRun(after);
}

export function validateSchedule(schedule: string, timezone: string, now: Date): ScheduleValidation {
  if (!isValidTimezone(timezone)) {
    return { ok: false, reason: 'Invalid timezone' };
  }
  const job = createJob(schedule, timezone);
  if (job === null) {
    return { ok: false, reason: 'Invalid cron expression' };
  }
  return firesTooOften(job, now) ? { ok: false, reason: TOO_OFTEN } : { ok: true };
}

function firesTooOften(job: Cron, now: Date): boolean {
  const horizon = now.getTime() + FREQUENCY_HORIZON_MS;
  let previous = job.nextRun(now);
  for (let checked = 0; previous !== null && previous.getTime() <= horizon; checked += 1) {
    if (checked >= MAX_CHECKED_FIRES) return true;
    const fire = job.nextRun(previous);
    if (fire !== null && fire.getTime() - previous.getTime() < FIVE_MINUTES_MS) return true;
    previous = fire;
  }
  return false;
}

export function describeSchedule(schedule: string, timezone: string): string {
  return `${describePattern(schedule)} (${timezone})`;
}

function createJob(schedule: string, timezone: string): Cron | null {
  try {
    return new Cron(schedule, { paused: true, timezone });
  } catch {
    return null;
  }
}

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

function describePattern(schedule: string): string {
  const parts = schedule.trim().split(/\s+/);
  if (parts.length !== 5) {
    return schedule;
  }
  const minute = parts.at(0) ?? '';
  const hour = parts.at(1) ?? '';
  const dayOfMonth = parts.at(2) ?? '';
  const month = parts.at(3) ?? '';
  const dayOfWeek = parts.at(4) ?? '';
  if (dayOfMonth !== '*' || month !== '*') {
    return schedule;
  }
  const minuteOfDay = numericField(minute, 59);
  if (minuteOfDay === null) {
    return schedule;
  }
  if (dayOfWeek === '*') {
    return describePlainTiming(hour, minuteOfDay, schedule);
  }
  const dayDescription = describeDayOfWeek(dayOfWeek);
  const hourOfDay = numericField(hour, 23);
  if (dayDescription === null || hourOfDay === null) {
    return schedule;
  }
  return `${dayDescription} at ${pad(hourOfDay)}:${pad(minuteOfDay)}`;
}

function describePlainTiming(hour: string, minuteOfDay: number, schedule: string): string {
  const hourOfDay = numericField(hour, 23);
  if (hourOfDay !== null) {
    return `Every day at ${pad(hourOfDay)}:${pad(minuteOfDay)}`;
  }
  const step = stepField(hour, 23);
  if (step !== null) {
    return `Every ${step} ${step === 1 ? 'hour' : 'hours'} at :${pad(minuteOfDay)}`;
  }
  if (hour === '*') {
    return `Every hour at :${pad(minuteOfDay)}`;
  }
  return schedule;
}

function describeDayOfWeek(field: string): string | null {
  if (field === '1-5' || field.toUpperCase() === 'MON-FRI') {
    return 'Every weekday';
  }
  const numeric = /^\d$/.test(field) ? Number(field) : WEEKDAY_NUMBER_BY_ABBREVIATION.get(field.toLowerCase());
  const name = numeric === undefined ? undefined : WEEKDAY_NAMES.at(numeric);
  return name === undefined ? null : `Every ${name}`;
}

function numericField(field: string, max: number): number | null {
  if (!/^\d+$/.test(field)) {
    return null;
  }
  const value = Number(field);
  return value <= max ? value : null;
}

function stepField(field: string, max: number): number | null {
  if (!/^\*\/\d+$/.test(field)) {
    return null;
  }
  const step = Number(field.slice(2));
  return step >= 1 && step <= max ? step : null;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
