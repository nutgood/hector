import type { CreateProviderRequest, Model, Provider, ProviderKind, UpdateProviderRequest } from '@hector/protocol';
import { ModelChain, ModelList, ProviderList, ProviderResponse } from '@hector/protocol';
import type { Api } from './api';

export function fetchModels(client: Api): Promise<Model[]> {
  return client.request('/models', 'GET', ModelList).then((data) => data.items);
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

export function validateProviderDraft(draft: ProviderDraft): string[] {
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
    ...(draft.kind === 'openai_compatible' ? { baseUrl: draft.baseUrl } : {}),
  };
}

export function createProvider(client: Api, draft: ProviderDraft, apiKey: string | null): Promise<Provider> {
  const body: CreateProviderRequest = {
    ...draftBody(draft),
    ...(apiKey === null ? {} : { apiKey }),
  };
  return client.request('/admin/providers', 'POST', ProviderResponse, body).then((data) => data.provider);
}

export function updateProvider(client: Api, id: string, draft: ProviderDraft, key: ApiKeyUpdate): Promise<Provider> {
  const body: UpdateProviderRequest = {
    ...draftBody(draft),
    ...(key.action === 'keep' ? {} : { apiKey: key.action === 'clear' ? null : key.value }),
  };
  return client
    .request(`/admin/providers/${encodeURIComponent(id)}`, 'PATCH', ProviderResponse, body)
    .then((data) => data.provider);
}

export function deleteProvider(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/admin/providers/${encodeURIComponent(id)}`, 'DELETE');
}
