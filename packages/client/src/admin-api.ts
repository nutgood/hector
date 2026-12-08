import type { AuditEvent, AuditPage, CreateInviteRequest, CreateInviteResponse, Invite, User } from '@hector/protocol';
import {
  AuditPage as AuditPageSchema,
  CreateInviteResponse as CreateInviteResponseSchema,
  InviteList,
  UserList,
  UserResponse,
} from '@hector/protocol';
import type { Api } from './api';

export function listUsers(client: Api): Promise<User[]> {
  return client.request('/admin/users', 'GET', UserList).then((data) => data.items);
}

export function setUserEnabled(client: Api, id: string, enabled: boolean): Promise<User> {
  const action = enabled ? 'enable' : 'disable';
  return client
    .request(`/admin/users/${encodeURIComponent(id)}/${action}`, 'POST', UserResponse)
    .then((data) => data.user);
}

export function listInvites(client: Api): Promise<Invite[]> {
  return client.request('/admin/invites', 'GET', InviteList).then((data) => data.items);
}

export function createInvite(client: Api, body: CreateInviteRequest): Promise<CreateInviteResponse> {
  return client.request('/admin/invites', 'POST', CreateInviteResponseSchema, body);
}

export function revokeInvite(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/admin/invites/${encodeURIComponent(id)}`, 'DELETE');
}

export function signOutEveryone(client: Api): Promise<void> {
  return client.requestVoid('/admin/signout-all', 'POST');
}

export function auditPath(scope: 'admin' | 'me', cursor: string | null, limit = 50): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor !== null) params.set('cursor', cursor);
  return `${scope === 'admin' ? '/admin/audit' : '/audit'}?${params.toString()}`;
}

export function listAudit(client: Api, scope: 'admin' | 'me', cursor: string | null): Promise<AuditPage> {
  return client.request(auditPath(scope, cursor), 'GET', AuditPageSchema);
}

export type InviteState = 'pending' | 'used' | 'revoked' | 'expired';

export function inviteState(invite: Pick<Invite, 'usedAt' | 'revokedAt' | 'expiresAt'>, now: Date): InviteState {
  if (invite.usedAt !== null) return 'used';
  if (invite.revokedAt !== null) return 'revoked';
  return new Date(invite.expiresAt).getTime() <= now.getTime() ? 'expired' : 'pending';
}

export function sortInvites<T extends Pick<Invite, 'usedAt' | 'revokedAt' | 'expiresAt' | 'createdAt'>>(
  invites: T[],
  now: Date,
): T[] {
  const rank = (invite: T) => (inviteState(invite, now) === 'pending' ? 0 : 1);
  return [...invites].sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
}

export function auditActionLabel(action: string): string {
  const words = action.replace(/[._]+/g, ' ').trim();
  return words.length === 0 ? action : `${words[0]?.toUpperCase() ?? ''}${words.slice(1)}`;
}

export function auditFields(event: Pick<AuditEvent, 'data'>): [string, string][] {
  return Object.entries(event.data)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    .map(([key, value]) => [key, String(value)]);
}

export function auditDetail(event: Pick<AuditEvent, 'data'>): string {
  return auditFields(event)
    .map(([key, value]) => `${key}: ${value}`)
    .join(' · ');
}

export function actorName(id: string | null, users: Pick<User, 'id' | 'displayName'>[]): string {
  if (id === null) return 'system';
  return users.find((user) => user.id === id)?.displayName ?? id.slice(0, 8);
}
