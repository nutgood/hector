import type { NotificationSettings } from '@hector/protocol';

export const MAX_DIGEST_TIMES = 6;
export const MAX_PUSH_BUDGET = 50;
export const HEARTBEAT_STEPS = [0, 1, 2, 3, 4, 6, 8, 12, 24, 48];

export function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function startingTimezone(saved: string, device: string): { timezone: string; detected: boolean } {
  if (saved === 'UTC' && device !== 'UTC') {
    return { timezone: device, detected: true };
  }
  return { timezone: saved, detected: false };
}

export function isTimezone(value: string): boolean {
  if (value.trim().length === 0) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}

export function normalizeClock(input: string): string | null {
  const match = /^(\d{1,2}):?(\d{2})$/.exec(input.trim());
  if (match === null) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) {
    return null;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function addDigestTime(times: string[], input: string): { times: string[]; error: string | null } {
  const time = normalizeClock(input);
  if (time === null) {
    return { times, error: 'Use 24-hour HH:MM, for example 08:00' };
  }
  if (times.includes(time)) {
    return { times, error: `${time} is already a digest time` };
  }
  if (times.length >= MAX_DIGEST_TIMES) {
    return { times, error: `At most ${MAX_DIGEST_TIMES} digest times` };
  }
  return { times: [...times, time].sort(), error: null };
}

export function stepHeartbeat(hours: number, direction: 1 | -1): number {
  if (direction === 1) {
    return HEARTBEAT_STEPS.find((step) => step > hours) ?? hours;
  }
  return [...HEARTBEAT_STEPS].reverse().find((step) => step < hours) ?? hours;
}

export function heartbeatSummary(hours: number): string {
  return hours === 0 ? 'off' : `every ${hours} h`;
}

export function quietSummary(quiet: NotificationSettings['quietHours']): string {
  return quiet === null ? 'off' : `${quiet.start}–${quiet.end}`;
}

export function sameSettings(a: NotificationSettings, b: NotificationSettings): boolean {
  return (
    a.timezone === b.timezone &&
    a.pushBudget === b.pushBudget &&
    a.heartbeatHours === b.heartbeatHours &&
    a.quietHours?.start === b.quietHours?.start &&
    a.quietHours?.end === b.quietHours?.end &&
    (a.quietHours === null) === (b.quietHours === null) &&
    a.digestTimes.join(',') === b.digestTimes.join(',')
  );
}

export function draftProblem(draft: NotificationSettings): string | null {
  if (!isTimezone(draft.timezone)) {
    return 'timezone';
  }
  if (draft.quietHours !== null) {
    if (normalizeClock(draft.quietHours.start) === null || normalizeClock(draft.quietHours.end) === null) {
      return 'quietHours';
    }
  }
  return null;
}

export function cleanDraft(draft: NotificationSettings): NotificationSettings {
  const quiet = draft.quietHours;
  return {
    ...draft,
    timezone: draft.timezone.trim(),
    quietHours:
      quiet === null
        ? null
        : { start: normalizeClock(quiet.start) ?? quiet.start, end: normalizeClock(quiet.end) ?? quiet.end },
  };
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = `${value}${'='.repeat((4 - (value.length % 4)) % 4)}`.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
