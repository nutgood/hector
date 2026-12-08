import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { embedMany } from 'ai';
import type { ModelRef, ProviderConfig } from './types';

export class EmbeddingUnsupportedError extends Error {
  constructor() {
    super('Anthropic does not support embeddings');
    this.name = 'EmbeddingUnsupportedError';
  }
}

export async function embed(input: {
  model: ModelRef;
  providers: Map<string, ProviderConfig>;
  texts: string[];
  signal?: AbortSignal;
  fetch?: typeof fetch;
}): Promise<number[][]> {
  const config = input.providers.get(input.model.providerId);
  if (config === undefined) throw new Error('Embedding provider not found');
  if (config.kind === 'anthropic') throw new EmbeddingUnsupportedError();
  const apiKey = config.apiKey ?? undefined;
  const fetchFn = config.fetch ?? input.fetch;
  const model =
    config.kind === 'openai'
      ? createOpenAI({ apiKey, fetch: fetchFn }).textEmbeddingModel(input.model.modelId)
      : createOpenAICompatible({
          name: config.id,
          baseURL: config.baseUrl ?? '',
          apiKey,
          fetch: fetchFn,
        }).textEmbeddingModel(input.model.modelId);
  if (input.texts.length === 0) return [];
  const result = await embedMany({ model, values: input.texts, abortSignal: input.signal });
  return result.embeddings;
}
