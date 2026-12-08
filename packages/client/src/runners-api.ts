import type {
  Runner,
  RunnerPairApproveRequest,
  RunnerUpdateRequest,
  Thread,
  UpdateThreadRequest,
} from '@hector/protocol';
import { RunnerList, RunnerResponse, ThreadResponse } from '@hector/protocol';
import type { Api } from './api';

const USER_CODE_LENGTH = 8;

export function listRunners(client: Api): Promise<Runner[]> {
  return client.request('/runners', 'GET', RunnerList).then((data) => data.items);
}

export function updateRunner(client: Api, id: string, update: RunnerUpdateRequest): Promise<Runner> {
  return client
    .request(`/runners/${encodeURIComponent(id)}`, 'PATCH', RunnerResponse, update)
    .then((data) => data.runner);
}

export function revokeRunner(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/runners/${encodeURIComponent(id)}`, 'DELETE');
}

export function approvePairing(client: Api, userCode: string, name?: string): Promise<void> {
  const trimmed = name?.trim() ?? '';
  const body: RunnerPairApproveRequest = {
    userCode,
    ...(trimmed.length > 0 ? { name: trimmed } : {}),
  };
  return client.requestVoid('/runners/pair/approve', 'POST', body);
}

export function setThreadRunner(
  client: Api,
  threadId: string,
  binding: { runnerId: string | null; cwd: string | null },
): Promise<Thread> {
  const body: UpdateThreadRequest = { runnerId: binding.runnerId, cwd: binding.cwd };
  return client
    .request(`/threads/${encodeURIComponent(threadId)}`, 'PATCH', ThreadResponse, body)
    .then((data) => data.thread);
}

export function formatUserCode(input: string): string {
  const code = input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, USER_CODE_LENGTH);
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function isCompleteUserCode(input: string): boolean {
  return formatUserCode(input).length === USER_CODE_LENGTH + 1;
}

export function newRunners(before: Runner[], after: Runner[]): Runner[] {
  const known = new Set(before.map((runner) => runner.id));
  return after.filter((runner) => !known.has(runner.id));
}

export function runnerCode(runner: Pick<Runner, 'id'>): string {
  return `RN-${runner.id.slice(0, 4).toUpperCase()}`;
}
