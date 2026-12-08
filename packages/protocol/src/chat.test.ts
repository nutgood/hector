import { expect, test } from 'bun:test';
import {
  CreateProviderRequest,
  ModelChain,
  ModelChainRequest,
  ModelId,
  ModelList,
  ProbeProviderRequest,
  ProbeProviderResponse,
  ProbeResult,
  Provider,
  ProviderList,
  ProviderResponse,
  UpdateProviderRequest,
} from './chat';
import { at, uuidA } from './fixtures';

type Schema = { safeParse: (data: unknown) => { success: boolean } };

function rejects(label: string, schema: Schema, cases: [string, unknown][]): void {
  for (const [caseName, input] of cases) {
    test(`${label} rejects ${caseName}`, () => {
      expect(schema.safeParse(input).success).toBe(false);
    });
  }
}

function accepts(label: string, schema: Schema, cases: [string, unknown][]): void {
  for (const [caseName, input] of cases) {
    test(`${label} accepts ${caseName}`, () => {
      expect(schema.safeParse(input).success).toBe(true);
    });
  }
}

const modelId = `${uuidA}/gpt-4o-mini`;

const provider: Provider = {
  id: uuidA,
  name: 'Lab',
  kind: 'openai_compatible',
  baseUrl: 'https://llm.example.test/v1',
  models: ['gpt-4o-mini'],
  enabled: true,
  modelsAuto: false,
  source: 'ui',
  hasApiKey: true,
  createdAt: at,
};

const base = { name: 'Lab', models: ['gpt-4o-mini'], enabled: true };

accepts('CreateProviderRequest', CreateProviderRequest, [
  [
    'openai_compatible with an https base url',
    { ...base, kind: 'openai_compatible', baseUrl: 'https://llm.example.test/v1' },
  ],
  [
    'openai_compatible with an http base url',
    { ...base, kind: 'openai_compatible', baseUrl: 'http://10.0.0.5:8080/v1' },
  ],
  ['openai with an api key and no base url', { ...base, kind: 'openai', apiKey: 'sk-test' }],
  ['anthropic without a base url', { ...base, kind: 'anthropic' }],
  ['a trimmed name', { ...base, name: '  Lab  ', kind: 'openai' }],
  ['modelsAuto with empty models', { ...base, kind: 'openai', models: [], modelsAuto: true }],
]);

rejects('CreateProviderRequest', CreateProviderRequest, [
  ['openai_compatible without a base url', { ...base, kind: 'openai_compatible' }],
  ['openai with a base url', { ...base, kind: 'openai', baseUrl: 'https://llm.example.test/v1' }],
  ['anthropic with a base url', { ...base, kind: 'anthropic', baseUrl: 'https://llm.example.test/v1' }],
  ['a non-http base url', { ...base, kind: 'openai_compatible', baseUrl: 'ftp://llm.example.test' }],
  ['a malformed base url', { ...base, kind: 'openai_compatible', baseUrl: 'not a url' }],
  ['a missing base url key for a missing kind', { ...base }],
  ['empty models', { ...base, kind: 'openai', models: [] }],
  ['empty models with modelsAuto false', { ...base, kind: 'openai', models: [], modelsAuto: false }],
  ['51 models', { ...base, kind: 'openai', models: Array.from({ length: 51 }, (_, i) => `m${String(i)}`) }],
  ['an empty model id', { ...base, kind: 'openai', models: [''] }],
  ['a 201-char model id', { ...base, kind: 'openai', models: ['a'.repeat(201)] }],
  ['an empty name', { ...base, kind: 'openai', name: '  ' }],
  ['an 81-char name', { ...base, kind: 'openai', name: 'a'.repeat(81) }],
  ['an empty api key', { ...base, kind: 'openai', apiKey: '' }],
  ['an unknown kind', { ...base, kind: 'gemini' }],
  ['an unknown key', { ...base, kind: 'openai', tier: 1 }],
]);

accepts('UpdateProviderRequest', UpdateProviderRequest, [
  ['an empty object', {}],
  ['enabled only', { enabled: false }],
  ['apiKey null', { apiKey: null }],
  ['apiKey set', { apiKey: 'sk-new' }],
  ['models only', { models: ['m1', 'm2'] }],
  ['kind with base url', { kind: 'openai_compatible', baseUrl: 'https://llm.example.test/v1' }],
  ['kind with null base url', { kind: 'openai', baseUrl: null }],
  ['modelsAuto only', { modelsAuto: true }],
]);

rejects('UpdateProviderRequest', UpdateProviderRequest, [
  ['openai with a base url', { kind: 'openai', baseUrl: 'https://llm.example.test/v1' }],
  ['openai_compatible with a null base url', { kind: 'openai_compatible', baseUrl: null }],
  ['openai_compatible with a non-http base url', { kind: 'openai_compatible', baseUrl: 'ftp://llm.example.test' }],
  ['empty models', { models: [] }],
  ['empty models with modelsAuto false', { models: [], modelsAuto: false }],
  ['a 201-char model id', { models: ['a'.repeat(201)] }],
  ['an empty api key', { apiKey: '' }],
  ['an unknown key', { priority: 2 }],
  ['a non-string apiKey', { apiKey: 42 }],
]);

accepts('ModelId', ModelId, [
  [`uuid and model id`, modelId],
  ['a model id with a slash', `${uuidA}/a/b`],
]);

rejects('ModelId', ModelId, [
  ['a missing slash', uuidA],
  ['an empty model id', `${uuidA}/`],
  ['an uppercase uuid', `${uuidA.toUpperCase()}/m`],
  ['a short id', '550e8400-e29b-41d4-a716-44665544000/m'],
  ['a non-hex id', 'z50e8400-e29b-41d4-a716-446655440000/m'],
]);

test('Provider round-trips', () => {
  expect(Provider.parse(provider)).toEqual(provider);
});

rejects('Provider', Provider, [
  ['a missing hasApiKey', { ...provider, hasApiKey: undefined }],
  ['an unknown kind', { ...provider, kind: 'gemini' }],
  ['a non-url base url', { ...provider, baseUrl: 'llm.example.test' }],
  ['an array with a non-string model', { ...provider, models: [1] }],
  ['a missing modelsAuto', { ...provider, modelsAuto: undefined }],
  ['a missing source', { ...provider, source: undefined }],
  ['an unknown source', { ...provider, source: 'secret' }],
]);

test('ProbeResult round-trips', () => {
  const ok = { ok: true as const, models: ['m1'], latencyMs: 12 };
  const denied = { ok: false as const, error: 'unauthorized' as const };
  const bad = { ok: false as const, error: 'bad_response' as const, status: 500 };
  expect(ProbeResult.parse(ok)).toEqual(ok);
  expect(ProbeResult.parse(denied)).toEqual(denied);
  expect(ProbeResult.parse(bad)).toEqual(bad);
});

rejects('ProbeResult', ProbeResult, [
  ['an unknown error code', { ok: false, error: 'nope' }],
  ['a non-integer latency', { ok: true, models: [], latencyMs: 1.5 }],
  ['a missing ok', { models: [], latencyMs: 5 }],
]);

rejects('ProbeProviderRequest', ProbeProviderRequest, [
  ['neither providerId nor kind', {}],
  ['openai_compatible without a base url', { kind: 'openai_compatible' }],
  ['openai with a base url', { kind: 'openai', baseUrl: 'https://llm.example.test/v1' }],
  ['an empty api key', { kind: 'openai', apiKey: '' }],
  ['an empty model', { kind: 'openai', model: '' }],
]);

accepts('ProbeProviderRequest', ProbeProviderRequest, [
  ['providerId only', { providerId: uuidA }],
  ['kind and base url', { kind: 'openai_compatible', baseUrl: 'https://llm.example.test/v1' }],
  ['a provider with a model', { providerId: uuidA, model: 'gpt-4o-mini' }],
]);

test('ProbeProviderResponse round-trips', () => {
  const payload = {
    models: { ok: true as const, models: ['m1'], latencyMs: 3 },
    chat: { ok: true as const, latencyMs: 9 },
  };
  expect(ProbeProviderResponse.parse(payload)).toEqual(payload);
  const modelsOnly = { models: { ok: false as const, error: 'unreachable' as const } };
  expect(ProbeProviderResponse.parse(modelsOnly)).toEqual(modelsOnly);
});

test('ProviderList and ProviderResponse round-trip', () => {
  expect(ProviderList.parse({ items: [provider] })).toEqual({ items: [provider] });
  expect(ProviderResponse.parse({ provider })).toEqual({ provider });
});

const model = { id: modelId, providerName: 'Lab', modelId: 'gpt-4o-mini' };

test('ModelList round-trips', () => {
  expect(ModelList.parse({ items: [model], defaultChain: [modelId] })).toEqual({
    items: [model],
    defaultChain: [modelId],
  });
});

rejects('ModelList', ModelList, [
  ['a malformed model id', { items: [{ ...model, id: 'lab/gpt' }], defaultChain: [] }],
  ['a malformed default chain entry', { items: [model], defaultChain: ['lab/gpt'] }],
]);

accepts('ModelChain', ModelChain, [
  ['an empty chain', { chain: [] }],
  ['one entry', { chain: [modelId] }],
  ['five entries', { chain: Array.from({ length: 5 }, () => modelId) }],
]);

rejects('ModelChain', ModelChain, [['a non-string entry', { chain: [1] }]]);

accepts('ModelChainRequest', ModelChainRequest, [
  ['one entry', { chain: [modelId] }],
  ['five entries', { chain: Array.from({ length: 5 }, (_, i) => `${uuidA}/m${String(i)}`) }],
]);

rejects('ModelChainRequest', ModelChainRequest, [
  ['an empty chain', { chain: [] }],
  ['six entries', { chain: Array.from({ length: 6 }, (_, i) => `${uuidA}/m${String(i)}`) }],
  ['a malformed entry', { chain: ['lab/gpt'] }],
]);
