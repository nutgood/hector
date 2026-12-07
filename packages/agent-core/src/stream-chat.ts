import {
  type FilePart,
  type ImagePart,
  type LanguageModelUsage,
  type ModelMessage,
  streamText,
  type TextPart,
} from 'ai';
import { languageModel } from './providers';
import type { ChatMessage, ModelRef, ProviderConfig, StreamEvent, TokenUsage } from './types';

const MAX_ERROR_MESSAGE_LENGTH = 300;

export async function* streamChat(input: {
  chain: ModelRef[];
  providers: Map<string, ProviderConfig>;
  system: string;
  messages: ChatMessage[];
  signal: AbortSignal;
  fetch?: typeof fetch;
}): AsyncGenerator<StreamEvent> {
  let lastError: unknown;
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
          if (started) {
            yield { type: 'error', message: errorMessage(part.error) };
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
      if (started) {
        yield { type: 'error', message: errorMessage(error) };
        return;
      }
    }
  }
  if (lastError !== undefined) {
    yield { type: 'error', message: errorMessage(lastError) };
  }
}

function toModelMessages(messages: ChatMessage[]): ModelMessage[] {
  return messages.map((message) =>
    message.role === 'assistant'
      ? { role: 'assistant' as const, content: message.content }
      : { role: 'user' as const, content: toUserContent(message) },
  );
}

function toUserContent(message: ChatMessage): (TextPart | ImagePart | FilePart)[] {
  const parts: (TextPart | ImagePart | FilePart)[] = [];
  if (message.content !== '') {
    parts.push({ type: 'text', text: message.content });
  }
  for (const attachment of message.attachments) {
    if (attachment.mediaType.startsWith('image/')) {
      parts.push({ type: 'image', image: attachment.data, mediaType: attachment.mediaType });
    } else {
      parts.push({
        type: 'file',
        data: attachment.data,
        mediaType: attachment.mediaType,
        filename: attachment.name,
      });
    }
  }
  return parts;
}

function toUsage(usage: LanguageModelUsage): TokenUsage {
  return {
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
  };
}

function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const flat = text.replace(/\s+/g, ' ').trim();
  return (flat === '' ? 'model request failed' : flat).slice(0, MAX_ERROR_MESSAGE_LENGTH);
}
