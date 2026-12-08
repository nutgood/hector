import type { InboxPriority, NotificationSettings } from '@hector/protocol';
import { Cron } from 'croner';

export type { NotificationSettings };

export type Decision = { kind: 'push-now' } | { kind: 'hold'; until: Date } | { kind: 'digest' };

export interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const NEVER = new Date(8640000000000000);
const DIGEST_LOOKBACK_MS = 26 * 60 * 60 * 1000;

export function decideDelivery(
  item: { priority: InboxPriority },
  settings: NotificationSettings,
  state: { unpromptedPushesToday: number },
  now: Date,
): Decision {
  if (item.priority === 'normal') {
    return { kind: 'digest' };
  }
  const quiet = isQuietTime(settings, now);
  if (item.priority === 'blocker') {
    return quiet ? { kind: 'hold', until: quietEnds(settings, now) } : { kind: 'push-now' };
  }
  if (!quiet && state.unpromptedPushesToday < settings.pushBudget) {
    return { kind: 'push-now' };
  }
  return { kind: 'digest' };
}

export function isQuietTime(settings: NotificationSettings, now: Date): boolean {
  const quietHours = settings.quietHours;
  if (quietHours === null) {
    return false;
  }
  const wall = wallParts(settings.timezone, now);
  const minutesOfDay = wall.hour * 60 + wall.minute;
  const start = clockToMinutes(quietHours.start);
  const end = clockToMinutes(quietHours.end);
  if (start <= end) {
    return minutesOfDay >= start && minutesOfDay < end;
  }
  return minutesOfDay >= start || minutesOfDay < end;
}

export function quietEnds(settings: NotificationSettings, now: Date): Date {
  const quietHours = settings.quietHours;
  if (quietHours === null) {
    return now;
  }
  return nextDailyFire(settings.timezone, quietHours.end, now);
}

export function localDayKey(timezone: string, now: Date): string {
  const wall = wallParts(timezone, now);
  return `${wall.year}-${pad(wall.month)}-${pad(wall.day)}`;
}

export function nextDigestTime(settings: NotificationSettings, now: Date): Date {
  if (settings.digestTimes.length === 0) {
    return NEVER;
  }
  const times = settings.digestTimes.map((clock) => nextDailyFire(settings.timezone, clock, now).getTime());
  return new Date(Math.min(...times));
}

export function latestDigestTime(settings: NotificationSettings, now: Date): Date | null {
  const lookbackStart = new Date(now.getTime() - DIGEST_LOOKBACK_MS);
  let latest: Date | null = null;
  for (const clock of settings.digestTimes) {
    let fire = nextDailyFire(settings.timezone, clock, lookbackStart);
    while (fire.getTime() <= now.getTime()) {
      if (latest === null || fire.getTime() > latest.getTime()) latest = fire;
      fire = nextDailyFire(settings.timezone, clock, fire);
    }
  }
  return latest;
}

export function wallParts(timezone: string, date: Date): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date);
  const number = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((candidate) => candidate.type === type);
    if (part === undefined) {
      throw new Error(`Missing ${type} in localized date`);
    }
    return Number(part.value);
  };
  return {
    year: number('year'),
    month: number('month'),
    day: number('day'),
    hour: number('hour') % 24,
    minute: number('minute'),
  };
}

function nextDailyFire(timezone: string, clock: string, after: Date): Date {
  const [hour, minute] = clock.split(':').map(Number);
  const expression = `${minute ?? 0} ${hour ?? 0} * * *`;
  const next = new Cron(expression, { paused: true, timezone }).nextRun(after);
  if (next === null) {
    throw new Error(`Daily time ${clock} in ${timezone} has no future fire`);
  }
  return next;
}

function clockToMinutes(clock: string): number {
  const [hour, minute] = clock.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
