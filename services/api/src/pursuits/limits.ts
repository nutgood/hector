import type { PursuitSettings } from '@hector/protocol';
import type { PursuitInstanceSettings } from './settings';

export const MAX_QUEUED_OR_RUNNING = 5;
export const MAX_DEPTH = 2;

export type QueueRefusal = 'disabled' | 'paused' | 'queue_full' | 'daily_limit' | 'too_deep';

export type QueueDecision = { ok: true } | { ok: false; reason: QueueRefusal };

export interface QueueInput {
  settings: Pick<PursuitSettings, 'enabled' | 'perDay'>;
  instance: Pick<PursuitInstanceSettings, 'pursuitsPaused'>;
  queuedOrRunning: number;
  startedToday: number;
  depth: number;
}

export function canQueue(input: QueueInput): QueueDecision {
  if (!input.settings.enabled) return { ok: false, reason: 'disabled' };
  if (input.instance.pursuitsPaused) return { ok: false, reason: 'paused' };
  if (input.depth > MAX_DEPTH) return { ok: false, reason: 'too_deep' };
  if (input.queuedOrRunning >= MAX_QUEUED_OR_RUNNING) return { ok: false, reason: 'queue_full' };
  if (input.startedToday >= input.settings.perDay) return { ok: false, reason: 'daily_limit' };
  return { ok: true };
}

const DAY_MS = 24 * 60 * 60 * 1000;

interface LocalParts {
  year: number;
  month: number;
  day: number;
  wallMs: number;
}

function localParts(at: Date, timezone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);
  const year = part('year');
  const month = part('month');
  const day = part('day');
  return {
    year,
    month,
    day,
    wallMs: Date.UTC(year, month - 1, day, part('hour'), part('minute'), part('second')),
  };
}

function offsetAt(at: Date, timezone: string): number {
  const wholeSecond = Math.floor(at.getTime() / 1000) * 1000;
  return localParts(new Date(wholeSecond), timezone).wallMs - wholeSecond;
}

export function startOfLocalDay(now: Date, timezone: string): Date {
  const today = localParts(now, timezone);
  const midnightWall = Date.UTC(today.year, today.month - 1, today.day);
  const offsets = new Set(
    [midnightWall - DAY_MS / 2, midnightWall, midnightWall + DAY_MS / 2].map((probe) =>
      offsetAt(new Date(probe), timezone),
    ),
  );
  const sameDay = [...offsets]
    .map((offset) => midnightWall - offset)
    .filter((candidate) => {
      const local = localParts(new Date(candidate), timezone);
      return local.year === today.year && local.month === today.month && local.day === today.day;
    });
  return new Date(sameDay.length === 0 ? midnightWall - offsetAt(now, timezone) : Math.min(...sameDay));
}
