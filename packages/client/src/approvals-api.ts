import type {
  Approval,
  ApprovalDecisionRequest,
  ApprovalStatus,
  UpdateUserSettingsRequest,
  UserSettings,
} from '@hector/protocol';
import { ApprovalList, ApprovalResponse, UserSettings as UserSettingsSchema } from '@hector/protocol';
import type { Api } from './api';

export function listApprovals(client: Api, status?: ApprovalStatus): Promise<Approval[]> {
  const query = status === undefined ? '' : `?status=${status}`;
  return client.request(`/approvals${query}`, 'GET', ApprovalList).then((data) => data.items);
}

export function decideApproval(
  client: Api,
  id: string,
  decision: ApprovalDecisionRequest['decision'],
): Promise<Approval> {
  const body: ApprovalDecisionRequest = { decision };
  return client
    .request(`/approvals/${encodeURIComponent(id)}`, 'POST', ApprovalResponse, body)
    .then((data) => data.approval);
}

export function fetchUserSettings(client: Api): Promise<UserSettings> {
  return client.request('/me/settings', 'GET', UserSettingsSchema);
}

export function saveUserSettings(client: Api, settings: UpdateUserSettingsRequest): Promise<UserSettings> {
  return client.request('/me/settings', 'PUT', UserSettingsSchema, settings);
}

export function firstPendingThread(approvals: Approval[]): string | null {
  const pending = approvals
    .filter((approval) => approval.status === 'pending')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return pending[0]?.threadId ?? null;
}
