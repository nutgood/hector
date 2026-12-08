import { afterAll, expect, test } from 'bun:test';
import { EmbeddingUnsupportedError, embed } from './embed';
import { startMockModelServer } from './test-mock-server';

const mock = startMockModelServer();
afterAll(() => mock.stop());

test('embeds texts using the compatible provider', async () => {
  mock.setEmbeddings('embed', { hello: [0, 1], world: [1, 0] });
  const providers = new Map([
    ['srv', { id: 'srv', kind: 'openai_compatible' as const, baseUrl: `${mock.baseUrl}/v1`, apiKey: null }],
  ]);
  expect(await embed({ model: { providerId: 'srv', modelId: 'embed' }, providers, texts: ['hello', 'world'] })).toEqual(
    [
      [0, 1],
      [1, 0],
    ],
  );
});

test('rejects Anthropic embeddings', async () => {
  const providers = new Map([['srv', { id: 'srv', kind: 'anthropic' as const, baseUrl: null, apiKey: null }]]);
  expect(embed({ model: { providerId: 'srv', modelId: 'embed' }, providers, texts: ['hello'] })).rejects.toBeInstanceOf(
    EmbeddingUnsupportedError,
  );
});
