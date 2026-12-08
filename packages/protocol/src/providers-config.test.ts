import { expect, test } from 'bun:test';
import { ProvidersFile } from './providers-config';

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

const entry = { name: 'omlx', kind: 'openai_compatible', baseUrl: 'http://omlx.svc:8000/v1' };

accepts('ProvidersFile', ProvidersFile, [
  ['auto models without enabled', { providers: [{ ...entry, models: 'auto' }] }],
  ['an explicit model list', { providers: [{ ...entry, models: ['a', 'b'], enabled: false }] }],
  ['a key for a hosted kind', { providers: [{ name: 'Open', kind: 'openai', apiKey: 'sk-test', models: ['m'] }] }],
  ['anthropic without a base url', { providers: [{ name: 'Anth', kind: 'anthropic', models: ['m'] }] }],
  ['no default chain', { providers: [{ name: 'A', kind: 'openai', models: ['m'] }] }],
  [
    'a default chain of providerName/modelId',
    {
      providers: [{ ...entry, models: 'auto' }],
      defaultChain: ['omlx/Qwen3.8-Flash', 'omlx/a/b'],
    },
  ],
]);

rejects('ProvidersFile', ProvidersFile, [
  ['missing providers', {}],
  ['a non-array providers value', { providers: 'A' }],
  ['an unknown top-level key', { providers: [], extra: 1 }],
  ['an unknown entry key', { providers: [{ ...entry, models: 'auto', tier: 1 }] }],
  ['openai_compatible without a base url', { providers: [{ name: 'A', kind: 'openai_compatible', models: 'auto' }] }],
  [
    'openai with a base url',
    { providers: [{ name: 'A', kind: 'openai', baseUrl: 'http://x.test/v1', models: 'auto' }] },
  ],
  [
    'anthropic with a base url',
    { providers: [{ name: 'A', kind: 'anthropic', baseUrl: 'http://x.test/v1', models: 'auto' }] },
  ],
  [
    'a non-http base url',
    { providers: [{ name: 'A', kind: 'openai_compatible', baseUrl: 'ftp://x.test', models: 'auto' }] },
  ],
  ['an empty model list', { providers: [{ name: 'A', kind: 'openai', models: [] }] }],
  ['a models value that is neither auto nor a list', { providers: [{ name: 'A', kind: 'openai', models: 'manual' }] }],
  [
    'a 51-model list',
    { providers: [{ name: 'A', kind: 'openai', models: Array.from({ length: 51 }, (_, i) => `m${String(i)}`) }] },
  ],
  ['an unknown kind', { providers: [{ name: 'A', kind: 'gemini', models: 'auto' }] }],
  ['an empty name', { providers: [{ ...entry, name: '', models: 'auto' }] }],
  ['an empty api key', { providers: [{ name: 'A', kind: 'openai', apiKey: '', models: 'auto' }] }],
  ['a non-string enabled', { providers: [{ ...entry, models: 'auto', enabled: 'yes' }] }],
  [
    'duplicate provider names',
    {
      providers: [
        { name: 'A', kind: 'openai', models: 'auto' },
        { name: 'A', kind: 'openai', models: 'auto' },
      ],
    },
  ],
  ['a default chain entry without a slash', { providers: [], defaultChain: ['model-only'] }],
  ['a default chain entry without a name', { providers: [], defaultChain: ['/model'] }],
  ['a default chain entry without a model', { providers: [], defaultChain: ['provider/'] }],
  ['six default chain entries', { providers: [], defaultChain: ['a/b', 'c/d', 'e/f', 'g/h', 'i/j', 'k/l'] }],
]);

test('ProvidersFile defaults enabled to true and keeps the parsed shape', () => {
  const parsed = ProvidersFile.parse({
    providers: [
      { ...entry, apiKey: 'sk-cfg', models: 'auto' },
      { name: ' Hosted ', kind: 'openai', models: ['m-1'], enabled: false },
    ],
    defaultChain: ['omlx/Qwen3.8'],
  });
  expect(parsed.providers[0]?.enabled).toBe(true);
  expect(parsed.providers[1]?.name).toBe('Hosted');
  expect(parsed.defaultChain).toEqual(['omlx/Qwen3.8']);
});
