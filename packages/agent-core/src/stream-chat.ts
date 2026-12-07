import {
  APICallError,
  type FilePart,
  type LanguageModelUsage,
  type ModelMessage,
  StreamProviderError,
  streamText,
  type TextPart,
} from 'ai';
import { languageModel } from './providers';
import type { ChatMessage, ModelRef, ProviderConfig, StreamEvent, TokenUsage } from './types';

const PROVIDER_ERROR_MESSAGE = 'The model provider returned an error';
const NO_OUTPUT_MESSAGE = 'No model produced a response';

export interface ProviderErrorInfo {
  model: string;
  status: number | null;
  name: string;
}

export async function* streamChat(input: {
  chain: ModelRef[];
  providers: Map<string, ProviderConfig>;
  system: string;
  messages: ChatMessage[];
  signal: AbortSignal;
  fetch?: typeof fetch;
  onProviderError?: (info: ProviderErrorInfo) => void;
}): AsyncGenerator<StreamEvent> {
  let lastError: unknown;
  const report = (model: string, error: unknown): void => {
    input.onProviderError?.({ model, status: providerErrorStatus(error), name: errorName(error) });
  };
  for (const ref of input.chain) {
    if (input.signal.aborted) return;
    const config = input.providers.get(ref.providerId);
    if (config === undefined) continue;
    const model = `${ref.providerId}/${ref.modelId}`;
    let started = false;
    let failedBeforeStart = false;
    let usage: TokenUsage = { inputTokens: null, outputTokens: null };
    try {
      const result = streamText({
        model: languageModel(config, ref.modelId, input.fetch),
        system: input.system,
        messages: toModelMessages(input.messages),
        abortSignal: input.signal,
        maxRetries: 0,
        onError: () => {},
      });
      for await (const part of result.fullStream) {
        if (input.signal.aborted) return;
        if (part.type === 'text-delta') {
          if (!started) {
            started = true;
            yield { type: 'start', model };
          }
          yield { type: 'delta', text: part.text };
        } else if (part.type === 'finish') {
          usage = toUsage(part.totalUsage);
        } else if (part.type === 'abort') {
          return;
        } else if (part.type === 'error') {
          if (input.signal.aborted) return;
          lastError = part.error;
          report(model, part.error);
          if (started) {
            yield { type: 'error', message: PROVIDER_ERROR_MESSAGE };
            return;
          }
          failedBeforeStart = true;
          break;
        }
      }
      if (!failedBeforeStart && started) {
        yield { type: 'finish', model, usage };
        return;
      }
    } catch (error) {
      if (input.signal.aborted) return;
      lastError = error;
      report(model, error);
      if (started) {
        yield { type: 'error', message: PROVIDER_ERROR_MESSAGE };
        return;
      }
    }
  }
  if (input.signal.aborted) return;
  yield { type: 'error', message: lastError === undefined ? NO_OUTPUT_MESSAGE : PROVIDER_ERROR_MESSAGE };
}

function toModelMessages(messages: ChatMessage[]): ModelMessage[] {
  return messages.map((message) =>
    message.role === 'assistant'
      ? { role: 'assistant' as const, content: message.content }
      : { role: 'user' as const, content: toUserContent(message) },
  );
}

function toUserContent(message: ChatMessage): (TextPart | FilePart)[] {
  const parts: (TextPart | FilePart)[] = [];
  if (message.content !== '') {
    parts.push({ type: 'text', text: message.content });
  }
  for (const attachment of message.attachments) {
    parts.push({
      type: 'file',
      data: attachment.data,
      mediaType: attachment.mediaType,
      filename: attachment.name,
    });
  }
  return parts;
}

function toUsage(usage: LanguageModelUsage): TokenUsage {
  return {
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
  };
}

function providerErrorStatus(error: unknown): number | null {
  if (error instanceof APICallError || error instanceof StreamProviderError) {
    return error.statusCode ?? null;
  }
  return null;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}
