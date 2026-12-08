import type { Model, Thread } from '@hector/protocol';
import { ApiError } from './api';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function daysBetween(iso: string, now: Date): number {
  return Math.round((startOfDay(now) - startOfDay(new Date(iso))) / DAY_MS);
}

export function clockTime(iso: string): string {
  const date = new Date(iso);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function messageTime(iso: string, now: Date): string {
  const days = daysBetween(iso, now);
  if (days <= 0) {
    return clockTime(iso);
  }
  if (days === 1) {
    return `yesterday at ${clockTime(iso)}`;
  }
  return dateTime(iso);
}

export function threadTime(iso: string, now: Date): string {
  const days = daysBetween(iso, now);
  const date = new Date(iso);
  if (days <= 0) {
    return clockTime(iso);
  }
  if (days < 7) {
    return WEEKDAYS[date.getDay()] ?? '';
  }
  return `${MONTHS[date.getMonth()] ?? ''} ${date.getDate()}`;
}

export type ThreadGroupKey = 'today' | 'yesterday' | 'week' | 'older';

const GROUP_LABELS: Record<ThreadGroupKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'Previous 7 days',
  older: 'Older',
};

export function threadGroup(iso: string, now: Date): ThreadGroupKey {
  const days = daysBetween(iso, now);
  if (days <= 0) {
    return 'today';
  }
  if (days === 1) {
    return 'yesterday';
  }
  if (days <= 7) {
    return 'week';
  }
  return 'older';
}

export interface ThreadGroup {
  key: ThreadGroupKey;
  label: string;
  threads: Thread[];
}

export function groupThreads(threads: Thread[], now: Date): ThreadGroup[] {
  const sorted = [...threads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups: ThreadGroup[] = [];
  for (const thread of sorted) {
    const key = threadGroup(thread.updatedAt, now);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === key) {
      last.threads.push(thread);
    } else {
      groups.push({ key, label: GROUP_LABELS[key], threads: [thread] });
    }
  }
  return groups;
}

export function greeting(now: Date, name: string | null): string {
  const hour = now.getHours();
  const part = hour < 5 ? 'evening' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
  const first = name?.trim().split(/\s+/)[0] ?? '';
  return first.length > 0 ? `Good ${part}, ${first}.` : `Good ${part}.`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ModelLabel {
  model: string;
  provider: string | null;
}

export function modelLabel(id: string, models: Model[]): ModelLabel {
  const found = models.find((entry) => entry.id === id);
  if (found !== undefined) {
    return { model: found.modelId, provider: found.providerName.toLowerCase() };
  }
  const slash = id.indexOf('/');
  return { model: slash === -1 ? id : id.slice(slash + 1), provider: null };
}

export function errorText(cause: unknown): string {
  if (cause instanceof ApiError) {
    return `${cause.message} · ${cause.code}`;
  }
  return 'Something went wrong · client_error';
}

export function ordinal(index: number): string {
  return pad(index + 1);
}

export function relativeAge(iso: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) {
    return 'now';
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days}d`;
  }
  const date = new Date(iso);
  return `${MONTHS[date.getMonth()] ?? ''} ${date.getDate()}`;
}

export function dateTime(iso: string): string {
  const date = new Date(iso);
  return `${MONTHS[date.getMonth()] ?? ''} ${date.getDate()} ${clockTime(iso)}`;
}

export function timeAgo(iso: string, now: Date): string {
  const age = relativeAge(iso, now);
  if (age === 'now') return 'just now';
  return /^\d/.test(age) ? `${age} ago` : `on ${age}`;
}
