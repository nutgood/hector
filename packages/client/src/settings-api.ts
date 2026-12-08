import type {
  ChatProbeResult,
  CreateProviderRequest,
  Model,
  ProbeProviderRequest,
  ProbeResult,
  Provider,
  ProviderKind,
  UpdateProviderRequest,
} from '@hector/protocol';
import {
  AdminSettings as AdminSettingsSchema,
  ModelChain,
  ModelList,
  ProbeProviderResponse,
  ProviderList,
  ProviderResponse,
} from '@hector/protocol';
import type { Api } from './api';

export function fetchModels(client: Api): Promise<{ models: Model[]; defaultChain: string[] }> {
  return client
    .request('/models', 'GET', ModelList)
    .then((data) => ({ models: data.items, defaultChain: data.defaultChain }));
}

export function fetchModelChain(client: Api): Promise<string[]> {
  return client.request('/me/model-chain', 'GET', ModelChain).then((data) => data.chain);
}

export function saveModelChain(client: Api, chain: string[]): Promise<string[]> {
  return client.request('/me/model-chain', 'PUT', ModelChain, { chain }).then((data) => data.chain);
}

export type ProviderDraft = {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  models: string[];
  modelsAuto: boolean;
  enabled: boolean;
};

export type ApiKeyUpdate = { action: 'keep' } | { action: 'set'; value: string } | { action: 'clear' };

export function fetchProviders(client: Api): Promise<Provider[]> {
  return client.request('/admin/providers', 'GET', ProviderList).then((data) => data.items);
}

export function parseModels(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function validateProviderDraft(draft: Omit<ProviderDraft, 'modelsAuto'> & { modelsAuto?: boolean }): string[] {
  const problems: string[] = [];
  if (draft.name.length === 0) {
    problems.push('Name is required.');
  }
  if (draft.kind === 'openai_compatible' && draft.baseUrl.length === 0) {
    problems.push('Base URL is required for OpenAI-compatible providers.');
  }
  if (draft.models.length === 0) {
    problems.push('Add at least one model id.');
  }
  return problems;
}

function draftBody(draft: ProviderDraft) {
  return {
    name: draft.name,
    kind: draft.kind,
    models: draft.models,
    enabled: draft.enabled,
    ...(draft.modelsAuto ? { modelsAuto: true } : {}),
    ...(draft.kind === 'openai_compatible' ? { baseUrl: draft.baseUrl } : {}),
  };
}

export function createProvider(
  client: Api,
  draft: Omit<ProviderDraft, 'modelsAuto'> & { modelsAuto?: boolean },
  apiKey: string | null,
): Promise<Provider> {
  const body: CreateProviderRequest = {
    ...draftBody({ ...draft, modelsAuto: draft.modelsAuto === true }),
    ...(apiKey === null ? {} : { apiKey }),
  };
  return client.request('/admin/providers', 'POST', ProviderResponse, body).then((data) => data.provider);
}

export function updateProvider(
  client: Api,
  id: string,
  draft: Omit<ProviderDraft, 'modelsAuto'> & { modelsAuto?: boolean },
  key: ApiKeyUpdate,
): Promise<Provider> {
  const body: UpdateProviderRequest = {
    ...draftBody({ ...draft, modelsAuto: draft.modelsAuto === true }),
    ...(key.action === 'keep' ? {} : { apiKey: key.action === 'clear' ? null : key.value }),
  };
  return client
    .request(`/admin/providers/${encodeURIComponent(id)}`, 'PATCH', ProviderResponse, body)
    .then((data) => data.provider);
}

export function saveDefaultModelChain(client: Api, chain: string[]): Promise<string[]> {
  return client
    .request('/admin/settings', 'PUT', AdminSettingsSchema, { defaultModelChain: chain })
    .then((data) => data.defaultModelChain);
}

export function deleteProvider(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/admin/providers/${encodeURIComponent(id)}`, 'DELETE');
}

export type ProbeOutcome = { models: ProbeResult; chat?: ChatProbeResult };

export function probeProvider(
  client: Api,
  probe: Pick<ProbeProviderRequest, 'providerId' | 'kind' | 'baseUrl' | 'apiKey' | 'model'>,
): Promise<ProbeOutcome> {
  return client.request('/admin/providers/probe', 'POST', ProbeProviderResponse, probe);
}

export function refreshProviderModels(client: Api, id: string): Promise<Provider> {
  return client
    .request(`/admin/providers/${encodeURIComponent(id)}/refresh`, 'POST', ProviderResponse)
    .then((data) => data.provider);
}
