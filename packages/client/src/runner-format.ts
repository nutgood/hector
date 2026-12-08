import type { Runner } from '@hector/protocol';
import { sameOriginBaseUrl } from './api';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function lastSeenText(runner: Pick<Runner, 'online' | 'lastSeenAt'>, now: Date): string {
  if (runner.online) {
    return 'connected now';
  }
  if (runner.lastSeenAt === null) {
    return 'never connected';
  }
  const elapsed = Math.max(0, now.getTime() - new Date(runner.lastSeenAt).getTime());
  if (elapsed < MINUTE_MS) {
    return 'seen just now';
  }
  if (elapsed < HOUR_MS) {
    return `seen ${Math.floor(elapsed / MINUTE_MS)} min ago`;
  }
  if (elapsed < DAY_MS) {
    return `seen ${Math.floor(elapsed / HOUR_MS)} h ago`;
  }
  return `seen ${Math.floor(elapsed / DAY_MS)} d ago`;
}

export function runnerSummary(runners: Pick<Runner, 'online'>[]): string {
  if (runners.length === 0) {
    return 'none paired';
  }
  const online = runners.filter((runner) => runner.online).length;
  return `${runners.length} paired · ${online} online`;
}

export function serverOrigin(): string {
  return sameOriginBaseUrl() || 'https://your-server';
}

export function platformText(runner: Pick<Runner, 'platform' | 'version'>): string {
  return runner.version.length > 0 ? `${runner.platform} · v${runner.version}` : runner.platform;
}

export function sortRunners<T extends Pick<Runner, 'online' | 'name'>>(runners: T[]): T[] {
  return [...runners].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}
