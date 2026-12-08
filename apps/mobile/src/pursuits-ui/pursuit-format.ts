import type { Pursuit, PursuitSettings, PursuitStatus, PursuitUsage, Runner } from '@hector/protocol';

const MINUTE_MS = 60_000;

export const PURSUITS_PAUSED_NOTICE = 'paused by your admin · nothing new starts';

export type PursuitTone = 'accent' | 'success' | 'danger' | 'ink3';

const STATUS_TONES: Record<PursuitStatus, PursuitTone> = {
  running: 'accent',
  queued: 'ink3',
  done: 'success',
  failed: 'danger',
  stopped: 'ink3',
};

export function durationText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / MINUTE_MS);
  if (minutes < 1) {
    return '<1 min';
  }
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function elapsedMs(pursuit: Pick<Pursuit, 'startedAt' | 'finishedAt'>, now: Date): number | null {
  if (pursuit.startedAt === null) {
    return null;
  }
  const end = pursuit.finishedAt === null ? now.getTime() : new Date(pursuit.finishedAt).getTime();
  return Math.max(0, end - new Date(pursuit.startedAt).getTime());
}

export function stepsText(steps: number): string {
  return steps === 1 ? '1 step' : `${steps} steps`;
}

export function runnerName(runnerId: string | null, runners: Pick<Runner, 'id' | 'kind' | 'name'>[]): string | null {
  if (runnerId === null) {
    return null;
  }
  const runner = runners.find((entry) => entry.id === runnerId);
  return runner !== undefined && runner.kind === 'personal' ? runner.name : 'sandbox';
}

export function isStopping(pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt'>): boolean {
  return pursuit.status === 'running' && pursuit.stopRequestedAt !== null;
}

export function statusWord(pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt'>): string {
  return isStopping(pursuit) ? 'stopping' : pursuit.status;
}

export function statusTone(pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt'>): PursuitTone {
  return isStopping(pursuit) ? 'ink3' : STATUS_TONES[pursuit.status];
}

export function statusLine(
  pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt' | 'steps' | 'startedAt' | 'finishedAt' | 'runnerId'>,
  now: Date,
  runners: Pick<Runner, 'id' | 'kind' | 'name'>[],
): string {
  const elapsed = elapsedMs(pursuit, now);
  if (pursuit.status === 'queued' || elapsed === null) {
    return statusWord(pursuit);
  }
  const parts = [statusWord(pursuit), stepsText(pursuit.steps), durationText(elapsed)];
  const runner = pursuit.status === 'running' ? runnerName(pursuit.runnerId, runners) : null;
  return (runner === null ? parts : [...parts, runner]).join(' · ');
}

export function noticedLine(why: string): string {
  const trimmed = why.trim();
  return /^noticed\b/i.test(trimmed) ? trimmed : `Noticed ${trimmed}`;
}

export function canStop(pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt'>): boolean {
  return pursuit.stopRequestedAt === null && (pursuit.status === 'queued' || pursuit.status === 'running');
}

export interface PursuitGroups<T> {
  running: T[];
  queued: T[];
  done: T[];
}

export function groupPursuits<T extends Pick<Pursuit, 'status' | 'createdAt'>>(pursuits: T[]): PursuitGroups<T> {
  return {
    running: pursuits.filter((pursuit) => pursuit.status === 'running'),
    queued: pursuits
      .filter((pursuit) => pursuit.status === 'queued')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    done: pursuits.filter((pursuit) => pursuit.status !== 'running' && pursuit.status !== 'queued'),
  };
}

export function groupedNumber(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function compactNumber(value: number): string {
  if (value < 1000) {
    return String(value);
  }
  const [scaled, suffix] = value < 1_000_000 ? [value / 1000, 'k'] : [value / 1_000_000, 'M'];
  const text = scaled >= 100 ? String(Math.round(scaled)) : scaled.toFixed(1).replace(/\.0$/, '');
  return `${text}${suffix}`;
}

export function totalTokens(usage: PursuitUsage): number {
  return usage.inputTokens + usage.outputTokens;
}

export function tokensText(usage: PursuitUsage): string {
  return `${compactNumber(totalTokens(usage))} tok`;
}

export function usageDetail(usage: PursuitUsage): string {
  return `${groupedNumber(usage.inputTokens)} in · ${groupedNumber(usage.outputTokens)} out`;
}

export function usageTotals(pursuits: Pick<Pursuit, 'steps' | 'usage'>[]): string {
  const steps = pursuits.reduce((sum, pursuit) => sum + pursuit.steps, 0);
  const tokens = pursuits.reduce((sum, pursuit) => sum + totalTokens(pursuit.usage), 0);
  const count = pursuits.length === 1 ? '1 pursuit' : `${pursuits.length} pursuits`;
  return `${count} · ${stepsText(steps)} · ${compactNumber(tokens)} tokens`;
}

export function runningLabel(count: number): string {
  return `${count} running`;
}

export function perDayText(perDay: number): string {
  return `${perDay} a day`;
}

export function pursuitSettingsSummary(settings: Pick<PursuitSettings, 'enabled' | 'perDay'>): string {
  return settings.enabled ? `on · ${perDayText(settings.perDay)}` : 'off';
}
