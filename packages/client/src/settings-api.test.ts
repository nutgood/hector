import { afterEach, expect, test } from 'bun:test';
import type { AdminSettings, Model, Provider } from '@hector/protocol';
import type { Api } from './api';
import { createApi } from './api';
import type { ApiKeyUpdate, ProviderDraft } from './settings-api';
import {
  createProvider,
  deleteProvider,
  fetchModelChain,
  fetchModels,
  fetchProviders,
  parseModels,
  probeProvider,
  refreshProviderModels,
  saveDefaultModelChain,
  saveModelChain,
  updateProvider,
} from './settings-api';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const providerId = '2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11';
const modelA = `${providerId}/gpt-mini`;
const modelB = `${providerId}/claude-small`;
const stamp = '2026-12-07T10:00:00.000Z';

const modelRow: Model = { id: modelA, providerName: 'Primary', modelId: 'gpt-mini' };

const providerRow: Provider = {
  id: providerId,
  name: 'Primary',
  kind: 'openai_compatible',
  baseUrl: 'http://models.test/v1',
  models: ['gpt-mini'],
  enabled: true,
  modelsAuto: false,
  source: 'ui',
  hasApiKey: true,
  createdAt: stamp,
};

const adminSettings: AdminSettings = {
  embeddingModel: null,
  webSearch: null,
  toolPolicy: {},
  mcpServers: [],
  trustedMcpServers: [],
  defaultModelChain: [modelA],
  pursuitsPaused: false,
  maxSteps: 24,
  maxMinutes: 20,
};

const compatibleDraft: ProviderDraft = {
  name: 'Primary',
  kind: 'openai_compatible',
  baseUrl: 'http://models.test/v1',
  models: ['gpt-mini', 'gpt-large'],
  modelsAuto: false,
  enabled: true,
};

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type RecordedCall = { url: string; method: string; body: string | null };

function useFetch(response: Response): RecordedCall[] {
  const calls: RecordedCall[] = [];
  const stub = async (input: URL | Request | string, init?: RequestInit): Promise<Response> => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: init?.body === undefined || init?.body === null ? null : String(init.body),
    });
    return response;
  };
  globalThis.fetch = stub as typeof fetch;
  return calls;
}

function client(): Api {
  return createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
  });
}

function parsedBody(call: RecordedCall | undefined): Record<string, unknown> {
  expect(call?.body).toBeString();
  const parsed = JSON.parse(call?.body ?? '{}');
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('unreachable');
  }
  return parsed as Record<string, unknown>;
}

test('fetchModels gets /models and returns the items with the default chain', async () => {
  const calls = useFetch(json(200, { items: [modelRow], defaultChain: [modelA] }));

  const result = await fetchModels(client());

  expect(calls[0]?.url).toBe('http://api.test/api/v1/models');
  expect(calls[0]?.method).toBe('GET');
  expect(calls[0]?.body).toBeNull();
  expect(result.models).toEqual([modelRow]);
  expect(result.defaultChain).toEqual([modelA]);
});

test('fetchModelChain gets /me/model-chain and returns the chain', async () => {
  const calls = useFetch(json(200, { chain: [modelA, modelB] }));

  const chain = await fetchModelChain(client());

  expect(calls[0]?.url).toBe('http://api.test/api/v1/me/model-chain');
  expect(calls[0]?.method).toBe('GET');
  expect(chain).toEqual([modelA, modelB]);
});

test('saveModelChain puts the chain to /me/model-chain', async () => {
  const calls = useFetch(json(200, { chain: [modelA, modelB] }));

  const chain = await saveModelChain(client(), [modelA, modelB]);

  expect(calls[0]?.url).toBe('http://api.test/api/v1/me/model-chain');
  expect(calls[0]?.method).toBe('PUT');
  expect(parsedBody(calls[0])).toEqual({ chain: [modelA, modelB] });
  expect(chain).toEqual([modelA, modelB]);
});

test('fetchProviders gets /admin/providers and returns the items', async () => {
  const calls = useFetch(json(200, { items: [providerRow] }));

  const providers = await fetchProviders(client());

  expect(calls[0]?.url).toBe('http://api.test/api/v1/admin/providers');
  expect(calls[0]?.method).toBe('GET');
  expect(providers).toEqual([providerRow]);
});

test('createProvider posts the draft with the api key', async () => {
  const calls = useFetch(json(201, { provider: providerRow }));

  const provider = await createProvider(client(), compatibleDraft, 'sk-secret');

  expect(calls[0]?.url).toBe('http://api.test/api/v1/admin/providers');
  expect(calls[0]?.method).toBe('POST');
  expect(parsedBody(calls[0])).toEqual({
    name: 'Primary',
    kind: 'openai_compatible',
    baseUrl: 'http://models.test/v1',
    models: ['gpt-mini', 'gpt-large'],
    enabled: true,
    apiKey: 'sk-secret',
  });
  expect(provider.id).toBe(providerId);
});

test('createProvider omits the key and base url when unused', async () => {
  const calls = useFetch(json(201, { provider: providerRow }));
  const draft: ProviderDraft = { ...compatibleDraft, kind: 'openai', baseUrl: '' };

  await createProvider(client(), draft, null);

  expect(parsedBody(calls[0])).toEqual({
    name: 'Primary',
    kind: 'openai',
    models: ['gpt-mini', 'gpt-large'],
    enabled: true,
  });
});

const keyCases: { name: string; key: ApiKeyUpdate; expected: unknown; present: boolean }[] = [
  { name: 'keeps', key: { action: 'keep' }, expected: undefined, present: false },
  { name: 'sets', key: { action: 'set', value: 'sk-new' }, expected: 'sk-new', present: true },
  { name: 'clears', key: { action: 'clear' }, expected: null, present: true },
];

for (const tc of keyCases) {
  test(`updateProvider ${tc.name} the api key`, async () => {
    const calls = useFetch(json(200, { provider: providerRow }));

    const provider = await updateProvider(client(), providerId, compatibleDraft, tc.key);

    expect(calls[0]?.url).toBe(`http://api.test/api/v1/admin/providers/${providerId}`);
    expect(calls[0]?.method).toBe('PATCH');
    const body = parsedBody(calls[0]);
    expect('apiKey' in body).toBe(tc.present);
    expect(body.apiKey).toBe(tc.expected);
    expect(body.baseUrl).toBe('http://models.test/v1');
    expect(provider.id).toBe(providerId);
  });
}

test('deleteProvider deletes /admin/providers/:id', async () => {
  const calls = useFetch(new Response(null, { status: 204 }));

  await deleteProvider(client(), providerId);

  expect(calls[0]?.url).toBe(`http://api.test/api/v1/admin/providers/${providerId}`);
  expect(calls[0]?.method).toBe('DELETE');
  expect(calls[0]?.body).toBeNull();
});

const modelsCases: { name: string; input: string; expected: string[] }[] = [
  { name: 'commas', input: 'gpt-mini, gpt-large', expected: ['gpt-mini', 'gpt-large'] },
  { name: 'newlines', input: 'gpt-mini\ngpt-large', expected: ['gpt-mini', 'gpt-large'] },
  { name: 'mixed separators', input: ' a , b\nc , ', expected: ['a', 'b', 'c'] },
  { name: 'empty', input: ' , \n, ', expected: [] },
];

for (const tc of modelsCases) {
  test(`parseModels handles ${tc.name}`, () => {
    expect(parseModels(tc.input)).toEqual(tc.expected);
  });
}

const adminSettingsBody: AdminSettings = adminSettings;

test('probeProvider posts kind, endpoints, key and model to /admin/providers/probe', async () => {
  const calls = useFetch(
    json(200, { models: { ok: true, models: ['gpt-mini'], latencyMs: 41 }, chat: { ok: true, latencyMs: 120 } }),
  );

  const outcome = await probeProvider(client(), {
    kind: 'openai_compatible',
    baseUrl: 'http://models.test/v1',
    apiKey: 'sk-secret',
    model: 'gpt-mini',
  });

  expect(calls[0]?.url).toBe('http://api.test/api/v1/admin/providers/probe');
  expect(calls[0]?.method).toBe('POST');
  expect(parsedBody(calls[0])).toEqual({
    kind: 'openai_compatible',
    baseUrl: 'http://models.test/v1',
    apiKey: 'sk-secret',
    model: 'gpt-mini',
  });
  expect(outcome.models.ok).toBe(true);
  expect(outcome.chat?.ok).toBe(true);
});

test('probeProvider probes a stored provider by id without resending the key', async () => {
  const calls = useFetch(json(200, { models: { ok: false, error: 'unauthorized' } }));

  const outcome = await probeProvider(client(), { providerId, model: 'gpt-mini' });

  expect(parsedBody(calls[0])).toEqual({ providerId, model: 'gpt-mini' });
  expect(outcome.models.ok).toBe(false);
  if (outcome.models.ok === false) {
    expect(outcome.models.error).toBe('unauthorized');
    expect('status' in outcome.models).toBe(false);
  }
});

test('probeProvider reports bad_response with the upstream status', async () => {
  useFetch(
    json(200, {
      models: { ok: true, models: [], latencyMs: 3 },
      chat: { ok: false, error: 'bad_response', status: 503 },
    }),
  );

  const outcome = await probeProvider(client(), { providerId });

  if (outcome.chat === undefined || outcome.chat.ok === true) {
    throw new Error('expected a failed chat probe');
  }
  expect(outcome.chat.status).toBe(503);
});

test('refreshProviderModels posts to /admin/providers/:id/refresh', async () => {
  const calls = useFetch(json(200, { provider: { ...providerRow, models: ['gpt-mini', 'gpt-large'] } }));

  const provider = await refreshProviderModels(client(), providerId);

  expect(calls[0]?.url).toBe(`http://api.test/api/v1/admin/providers/${providerId}/refresh`);
  expect(calls[0]?.method).toBe('POST');
  expect(calls[0]?.body).toBeNull();
  expect(provider.models).toEqual(['gpt-mini', 'gpt-large']);
});

test('saveDefaultModelChain puts only the chain in the admin settings patch', async () => {
  const calls = useFetch(json(200, { ...adminSettingsBody, defaultModelChain: [modelA, modelB] }));

  const chain = await saveDefaultModelChain(client(), [modelA, modelB]);

  expect(calls[0]?.url).toBe('http://api.test/api/v1/admin/settings');
  expect(calls[0]?.method).toBe('PUT');
  expect(parsedBody(calls[0])).toEqual({ defaultModelChain: [modelA, modelB] });
  expect(chain).toEqual([modelA, modelB]);
});

test('createProvider sends modelsAuto and empty models for an auto provider', async () => {
  const calls = useFetch(json(201, { provider: { ...providerRow, modelsAuto: true } }));
  const draft = { ...compatibleDraft, models: [], modelsAuto: true };

  const provider = await createProvider(client(), draft, 'sk-secret');

  const body = parsedBody(calls[0]);
  expect(body.models).toEqual([]);
  expect(body.modelsAuto).toBe(true);
  expect(provider.modelsAuto).toBe(true);
});

test('updateProvider omits modelsAuto unless the provider is kept in sync', async () => {
  const calls = useFetch(json(200, { provider: { ...providerRow, modelsAuto: true } }));

  const provider = await updateProvider(
    client(),
    providerId,
    { ...compatibleDraft, modelsAuto: true },
    { action: 'keep' },
  );

  const body = parsedBody(calls[0]);
  expect(body.modelsAuto).toBe(true);
  expect('apiKey' in body).toBe(false);
  expect(provider.modelsAuto).toBe(true);
});
