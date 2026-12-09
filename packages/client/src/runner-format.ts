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

export const SANDBOX_PICKER_ID = 'sandbox';
export const SANDBOX_LABEL = 'Sandbox';
export const SANDBOX_SUBTITLE = 'Isolated Linux workspace with a browser';

export interface SandboxPickerEntry {
  value: typeof SANDBOX_PICKER_ID;
  label: string;
  sandbox: true;
  online: boolean | null;
  selected: boolean;
  runner: Runner | null;
}

export interface PersonalRunnerPickerEntry {
  value: string;
  label: string;
  sandbox: false;
  online: boolean;
  selected: boolean;
  runner: Runner;
}

export type RunnerPickerEntry = SandboxPickerEntry | PersonalRunnerPickerEntry;

export function threadSandboxRunner(runners: Runner[], runnerId: string | null): Runner | null {
  if (runnerId === null) {
    return null;
  }
  return runners.find((runner) => runner.kind === 'sandbox' && runner.id === runnerId) ?? null;
}

export function runnerDisplayName(runner: Pick<Runner, 'kind' | 'name'>): string {
  return runner.kind === 'sandbox' ? SANDBOX_LABEL : runner.name;
}

export function runnerBindingLabel(runners: Runner[], runnerId: string | null): string {
  if (runnerId === null) {
    return 'No runner';
  }
  if (runnerId === SANDBOX_PICKER_ID) {
    return SANDBOX_LABEL;
  }
  const runner = runners.find((entry) => entry.id === runnerId);
  return runner === undefined ? 'Unknown runner' : runnerDisplayName(runner);
}

export function runnerPickerEntries(input: {
  runners: Runner[];
  boundRunnerId: string | null;
  selection: string | null;
  sandboxEnabled: boolean;
}): RunnerPickerEntry[] {
  const ownSandbox = input.sandboxEnabled ? threadSandboxRunner(input.runners, input.boundRunnerId) : null;
  const chosen = ownSandbox !== null && input.selection === ownSandbox.id ? SANDBOX_PICKER_ID : input.selection;
  const entries: RunnerPickerEntry[] = [];
  if (input.sandboxEnabled) {
    entries.push({
      value: SANDBOX_PICKER_ID,
      label: SANDBOX_LABEL,
      sandbox: true,
      online: ownSandbox?.online ?? null,
      selected: chosen === SANDBOX_PICKER_ID,
      runner: ownSandbox,
    });
  }
  for (const runner of sortRunners(input.runners.filter((entry) => entry.kind === 'personal'))) {
    entries.push({
      value: runner.id,
      label: runner.name,
      sandbox: false,
      online: runner.online,
      selected: chosen === runner.id,
      runner,
    });
  }
  return entries;
}
