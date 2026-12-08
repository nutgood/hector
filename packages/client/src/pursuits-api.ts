import type {
  AdminPursuit,
  AdminSettings,
  Pursuit,
  PursuitDetail,
  PursuitStatus,
  UpdateAdminSettingsRequest,
} from '@hector/protocol';
import {
  AdminPursuitList,
  AdminSettings as AdminSettingsSchema,
  PursuitDetail as PursuitDetailSchema,
  PursuitList,
  PursuitResponse,
} from '@hector/protocol';
import type { Api } from './api';

function statusQuery(status: PursuitStatus | undefined): string {
  return status === undefined ? '' : `?status=${status}`;
}

export function listPursuits(client: Api, status?: PursuitStatus): Promise<Pursuit[]> {
  return client.request(`/pursuits${statusQuery(status)}`, 'GET', PursuitList).then((data) => data.pursuits);
}

export function fetchPursuit(client: Api, id: string): Promise<PursuitDetail> {
  return client.request(`/pursuits/${encodeURIComponent(id)}`, 'GET', PursuitDetailSchema);
}

export function stopPursuit(client: Api, id: string): Promise<Pursuit> {
  return client
    .request(`/pursuits/${encodeURIComponent(id)}/stop`, 'POST', PursuitResponse)
    .then((data) => data.pursuit);
}

export function listAdminPursuits(client: Api, status?: PursuitStatus): Promise<AdminPursuit[]> {
  return client.request(`/admin/pursuits${statusQuery(status)}`, 'GET', AdminPursuitList).then((data) => data.pursuits);
}

export function fetchAdminSettings(client: Api): Promise<AdminSettings> {
  return client.request('/admin/settings', 'GET', AdminSettingsSchema);
}

export function saveAdminSettings(client: Api, patch: UpdateAdminSettingsRequest): Promise<AdminSettings> {
  return client.request('/admin/settings', 'PUT', AdminSettingsSchema, patch);
}
