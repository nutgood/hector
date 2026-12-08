import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import type { ProviderConfig } from './types';

export function languageModel(config: ProviderConfig, modelId: string, fetchImpl?: typeof fetch): LanguageModel {
  const apiKey = config.apiKey ?? undefined;
  const fetchFn = config.fetch ?? fetchImpl;
  switch (config.kind) {
    case 'openai':
      return createOpenAI({ apiKey, fetch: fetchFn })(modelId);
    case 'anthropic':
      return createAnthropic({ apiKey, fetch: fetchFn })(modelId);
    case 'openai_compatible': {
      if (config.baseUrl === null) {
        throw new Error(`provider ${config.id} is missing baseUrl`);
      }
      return createOpenAICompatible({
        name: config.id,
        baseURL: config.baseUrl,
        apiKey,
        fetch: fetchFn,
        includeUsage: true,
      })(modelId);
    }
  }
}
