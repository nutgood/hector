import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { APICallError, generateText, type LanguageModel } from 'ai';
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

export type CompletionProbeResult =
  | { ok: true; latencyMs: number }
  | { ok: false; status: number | null; timedOut: boolean };

export async function probeCompletion(
  config: ProviderConfig,
  modelId: string,
  options: { prompt: string; maxOutputTokens: number; timeoutMs: number },
): Promise<CompletionProbeResult> {
  const started = performance.now();
  try {
    await generateText({
      model: languageModel(config, modelId),
      prompt: options.prompt,
      maxOutputTokens: options.maxOutputTokens,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(options.timeoutMs),
    });
    return { ok: true, latencyMs: Math.round(performance.now() - started) };
  } catch (err) {
    const timedOut = abortedInChain(err);
    const status = err instanceof APICallError ? (err.statusCode ?? null) : null;
    return { ok: false, status, timedOut };
  }
}

function abortedInChain(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (current.name === 'TimeoutError' || current.name === 'AbortError') {
      return true;
    }
    current = current.cause;
  }
  return false;
}
