import type {
  InstallIntegrationRequest,
  IntegrationDiff as IntegrationDiffType,
  IntegrationInstallPayload as IntegrationInstallPayloadType,
  IntegrationListItem,
  IntegrationVersion,
  UpdateIntegrationRequest,
} from '@hector/protocol';
import {
  compareVersions,
  IntegrationDiff,
  IntegrationInstallPayload,
  IntegrationList,
  IntegrationResponse,
  IntegrationVersionList,
} from '@hector/protocol';
import type { Api } from './api';

function path(name: string): string {
  return `/integrations/${encodeURIComponent(name)}`;
}

export function listIntegrations(client: Api): Promise<IntegrationListItem[]> {
  return client.request('/integrations', 'GET', IntegrationList).then((data) => data.items);
}

export function listIntegrationVersions(client: Api, name: string): Promise<IntegrationVersion[]> {
  return client
    .request(`${path(name)}/versions`, 'GET', IntegrationVersionList)
    .then((data) => [...data.items].sort((a, b) => compareVersions(b.version, a.version)));
}

export function integrationDiff(
  client: Api,
  name: string,
  versionId: string,
  fromVersionId?: string,
): Promise<IntegrationDiffType> {
  const query = fromVersionId === undefined ? '' : `?from=${encodeURIComponent(fromVersionId)}`;
  return client.request(`${path(name)}/versions/${encodeURIComponent(versionId)}/diff${query}`, 'GET', IntegrationDiff);
}

export function installIntegration(client: Api, name: string, versionId?: string): Promise<IntegrationListItem> {
  const body: InstallIntegrationRequest = versionId === undefined ? {} : { versionId };
  return client.request(`${path(name)}/install`, 'POST', IntegrationResponse, body).then((data) => data.integration);
}

export function updateIntegration(
  client: Api,
  name: string,
  body: UpdateIntegrationRequest,
): Promise<IntegrationListItem> {
  return client.request(path(name), 'PATCH', IntegrationResponse, body).then((data) => data.integration);
}

export function uninstallIntegration(client: Api, name: string): Promise<void> {
  return client.requestVoid(path(name), 'DELETE');
}

export function installRequestOf(approval: { kind: string; payload: unknown }): IntegrationInstallPayloadType | null {
  if (approval.kind !== 'install') return null;
  const parsed = IntegrationInstallPayload.safeParse(approval.payload);
  return parsed.success ? parsed.data : null;
}
