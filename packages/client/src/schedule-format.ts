import type { Job } from '@hector/protocol';
import { deviceTimezone } from './notification-format';

export interface SchedulePreset {
  key: string;
  label: string;
  schedule: string;
}

export const SCHEDULE_PRESETS: SchedulePreset[] = [
  { key: 'weekdays', label: 'Weekdays 07:00', schedule: '0 7 * * 1-5' },
  { key: 'daily', label: 'Daily 08:00', schedule: '0 8 * * *' },
  { key: 'mondays', label: 'Mondays 09:00', schedule: '0 9 * * 1' },
  { key: 'hourly', label: 'Hourly', schedule: '0 * * * *' },
];

export const MIN_WATCH_MINUTES = 15;

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_ABBREVIATIONS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function bounded(field: string, max: number, min = 0): number | null {
  if (!/^\d{1,2}$/.test(field)) {
    return null;
  }
  const value = Number(field);
  return value >= min && value <= max ? value : null;
}

function step(field: string, max: number): number | null {
  const match = /^\*\/(\d{1,2})$/.exec(field);
  if (match === null) {
    return null;
  }
  const value = Number(match[1]);
  return value >= 1 && value <= max ? value : null;
}

function hoursList(field: string): number[] | null {
  const hours = field.split(',').map((part) => bounded(part, 23));
  return hours.every((hour): hour is number => hour !== null) ? hours : null;
}

function dayNumber(field: string): number | null {
  const named = DAY_ABBREVIATIONS.indexOf(field.toLowerCase());
  if (named !== -1) {
    return named;
  }
  const value = bounded(field, 7);
  return value === null ? null : value % 7;
}

function daysPhrase(field: string): string | null {
  if (field === '*') {
    return 'Every day';
  }
  const normalized = field.toLowerCase();
  if (normalized === '1-5' || normalized === 'mon-fri') {
    return 'Weekdays';
  }
  if (normalized === '0,6' || normalized === '6,0' || normalized === 'sat,sun' || normalized === 'sun,sat') {
    return 'Weekends';
  }
  const days = field.split(',').map(dayNumber);
  if (!days.every((day): day is number => day !== null)) {
    return null;
  }
  if (days.length === 1) {
    const [only] = days;
    return only === undefined ? null : `${DAY_NAMES[only] ?? ''}s`;
  }
  return days.map((day) => DAY_SHORT[day] ?? '').join(', ');
}

function ordinalDay(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) {
    return `${day}th`;
  }
  const suffix = day % 10 === 1 ? 'st' : day % 10 === 2 ? 'nd' : day % 10 === 3 ? 'rd' : 'th';
  return `${day}${suffix}`;
}

function joinTimes(times: string[]): string {
  if (times.length <= 1) {
    return times.join('');
  }
  return `${times.slice(0, -1).join(', ')} and ${times[times.length - 1] ?? ''}`;
}

function describeFields(fields: string[]): string | null {
  const [minute = '', hour = '', dayOfMonth = '', month = '', dayOfWeek = ''] = fields;
  if (month !== '*') {
    return null;
  }
  const minuteStep = step(minute, 59);
  if (minuteStep !== null && hour === '*' && dayOfMonth === '*' && dayOfWeek === '*') {
    return minuteStep === 1 ? 'Every minute' : `Every ${minuteStep} minutes`;
  }
  const atMinute = bounded(minute, 59);
  if (atMinute === null) {
    return null;
  }
  const days = daysPhrase(dayOfWeek);
  if (hour === '*' && dayOfMonth === '*' && dayOfWeek === '*') {
    return atMinute === 0 ? 'Every hour, on the hour' : `Every hour at :${pad(atMinute)}`;
  }
  const hourStep = step(hour, 23);
  if (hourStep !== null && dayOfMonth === '*' && days !== null) {
    const base = `Every ${hourStep} hours at :${pad(atMinute)}`;
    return dayOfWeek === '*' ? base : `${base}, ${days.toLowerCase()}`;
  }
  const hours = hoursList(hour);
  if (hours === null) {
    return null;
  }
  const times = joinTimes(hours.map((value) => `${pad(value)}:${pad(atMinute)}`));
  if (dayOfMonth !== '*') {
    const day = bounded(dayOfMonth, 31, 1);
    return day === null || dayOfWeek !== '*' ? null : `Monthly on the ${ordinalDay(day)} at ${times}`;
  }
  return days === null ? null : `${days} at ${times}`;
}

export function describeCron(schedule: string): string {
  const trimmed = schedule.trim();
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) {
    return trimmed;
  }
  return describeFields(fields) ?? trimmed;
}

export function presetFor(schedule: string): SchedulePreset | null {
  const normalized = schedule.trim().split(/\s+/).join(' ');
  return SCHEDULE_PRESETS.find((preset) => preset.schedule === normalized) ?? null;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function everyText(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) {
    return `every ${minutes / 60} h`;
  }
  return `every ${minutes} min`;
}

export function heartbeatText(hours: number): string {
  return hours > 0 ? `every ${hours} h · managed in Notifications` : 'off · managed in Notifications';
}

export function scheduleLine(job: Job): string {
  if (job.kind === 'cron') {
    return `${job.schedule ?? ''} · ${job.timezone}`;
  }
  if (job.kind === 'watch') {
    return `${everyText(job.everyMinutes ?? 0)} · ${hostOf(job.url ?? '')}`;
  }
  return heartbeatText(Math.round((job.everyMinutes ?? 0) / 60));
}

export function jobDetail(job: Job, now: Date, localZone = deviceTimezone()): string {
  const next = nextRunText(job, now, localZone);
  if (job.kind === 'cron') {
    return `${describeCron(job.schedule ?? '')} · ${next}`;
  }
  if (job.kind === 'watch') {
    return `when “${job.condition ?? ''}” · ${next}`;
  }
  return next;
}

type WallClock = { dayIndex: number; weekday: number; month: number; day: number; time: string };

function localWallClock(date: Date): WallClock {
  return {
    dayIndex: Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS,
    weekday: date.getDay(),
    month: date.getMonth(),
    day: date.getDate(),
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

function zonedWallClock(date: Date, zone: string): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  const year = part('year');
  const month = part('month') - 1;
  const day = part('day');
  const dayIndex = Date.UTC(year, month, day) / DAY_MS;
  return {
    dayIndex,
    weekday: new Date(dayIndex * DAY_MS).getUTCDay(),
    month,
    day,
    time: `${pad(part('hour') % 24)}:${pad(part('minute'))}`,
  };
}

function wallClock(date: Date, zone: string | undefined): WallClock {
  return zone === undefined ? localWallClock(date) : zonedWallClock(date, zone);
}

function dayLabel(at: WallClock, today: WallClock): string {
  const days = at.dayIndex - today.dayIndex;
  if (days === 0) {
    return 'today';
  }
  if (days === 1) {
    return 'tomorrow';
  }
  if (days > 1 && days < 7) {
    return DAY_SHORT[at.weekday] ?? '';
  }
  return `${MONTHS[at.month] ?? ''} ${at.day}`;
}

export function whenText(iso: string, now: Date, zone?: string): string {
  const at = wallClock(new Date(iso), zone);
  return `${dayLabel(at, wallClock(now, zone))} ${at.time}`;
}

export function zoneCity(zone: string): string {
  const city = zone.split('/').at(-1) ?? zone;
  return city.replaceAll('_', ' ');
}

export function zonedWhenText(iso: string, now: Date, zone: string, localZone: string): string {
  const there = wallClock(new Date(iso), zone);
  const here = wallClock(new Date(iso), localZone);
  const thereDay = dayLabel(there, wallClock(now, zone));
  const hereDay = dayLabel(here, wallClock(now, localZone));
  if (there.time === here.time && thereDay === hereDay) {
    return `${thereDay} ${there.time}`;
  }
  const local = hereDay === thereDay ? here.time : `${hereDay} ${here.time}`;
  return `${thereDay} ${there.time} ${zoneCity(zone)} · ${local} your time`;
}

export function nextRunText(job: Job, now: Date, localZone = deviceTimezone()): string {
  if (job.runningSince !== null) {
    return 'running now';
  }
  if (!job.enabled) {
    return job.kind === 'heartbeat' ? 'off' : 'paused';
  }
  if (job.nextRunAt === null) {
    return 'not scheduled';
  }
  if (new Date(job.nextRunAt).getTime() <= now.getTime()) {
    return 'due now';
  }
  const when =
    job.kind === 'cron'
      ? zonedWhenText(job.nextRunAt, now, job.timezone, localZone)
      : whenText(job.nextRunAt, now, localZone);
  return `next ${when}`;
}

function capitalized(text: string): string {
  return text.length === 0 ? text : `${text[0]?.toUpperCase() ?? ''}${text.slice(1)}`;
}

function withoutRepeatedTime(schedule: string, next: string): string {
  const at = / at (\d{2}:\d{2})$/.exec(schedule)?.[1];
  return at !== undefined && next.startsWith('next ') && next.endsWith(` ${at}`) ? next.slice(0, -at.length - 1) : next;
}

export function jobSummary(job: Job, now: Date, localZone = deviceTimezone()): string {
  const next = nextRunText(job, now, localZone);
  if (job.kind === 'cron') {
    const schedule = describeCron(job.schedule ?? '');
    return `${schedule} · ${withoutRepeatedTime(schedule, next)}`;
  }
  if (job.kind === 'watch') {
    const minutes = job.everyMinutes ?? 0;
    const host = hostOf(job.url ?? '').replace(/^www\./, '');
    return `Checks ${host} ${minutes === 60 ? 'hourly' : everyText(minutes)} · ${next}`;
  }
  const hours = Math.round((job.everyMinutes ?? 0) / 60);
  return hours > 0 && job.enabled ? `Every ${hours} h · ${next}` : capitalized(next);
}

export function sortJobs(jobs: Job[]): Job[] {
  const rank = (job: Job): number => (job.kind === 'heartbeat' ? 0 : 1);
  return [...jobs].sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt));
}

export function parseEveryMinutes(text: string): number | null {
  if (!/^\d{1,5}$/.test(text.trim())) {
    return null;
  }
  return Number(text.trim());
}
