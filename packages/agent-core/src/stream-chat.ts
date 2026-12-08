import {
  APICallError,
  type FilePart,
  type FinishReason,
  isStepCount,
  type JSONValue,
  jsonSchema,
  type LanguageModelUsage,
  type ModelMessage,
  StreamProviderError,
  streamText,
  type TextPart,
  type ToolResultPart,
  type ToolSet,
  tool,
  zodSchema,
} from 'ai';
import { languageModel } from './providers';
import type {
  ChatAttachment,
  ChatMessage,
  ChatToolResult,
  ModelRef,
  ProviderConfig,
  StepFinishReason,
  StreamEvent,
  TokenUsage,
  ToolImage,
  ToolSpec,
} from './types';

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
  tools?: ToolSpec[];
  toolChoice?: 'none';
  fetch?: typeof fetch;
  onProviderError?: (info: ProviderErrorInfo) => void;
}): AsyncGenerator<StreamEvent> {
  let lastError: unknown;
  const tools = toToolSet(input.tools);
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
        messages: toModelMessages(input.messages, config.kind),
        abortSignal: input.signal,
        maxRetries: 0,
        onError: () => {},
        stopWhen: isStepCount(1),
        ...(tools === undefined ? {} : { tools }),
        ...(tools === undefined || input.toolChoice === undefined ? {} : { toolChoice: input.toolChoice }),
      });
      for await (const part of result.fullStream) {
        if (input.signal.aborted) return;
        if (part.type === 'text-delta' || part.type === 'tool-call') {
          if (!started) {
            started = true;
            yield { type: 'start', model };
          }
        }
        if (part.type === 'text-delta') {
          yield { type: 'delta', text: part.text };
        } else if (part.type === 'tool-call') {
          yield { type: 'tool-call', id: part.toolCallId, name: part.toolName, input: part.input };
        } else if (part.type === 'tool-error') {
          yield { type: 'tool-error', id: part.toolCallId };
        } else if (part.type === 'finish-step') {
          if (tools !== undefined) {
            yield { type: 'step-finish', reason: toStepFinishReason(part.finishReason), usage: toUsage(part.usage) };
          }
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

function toToolSet(tools: ToolSpec[] | undefined): ToolSet | undefined {
  if (tools === undefined || tools.length === 0) return undefined;
  const set: ToolSet = {};
  for (const spec of tools) {
    set[spec.name] = tool({
      description: spec.description,
      inputSchema: spec.jsonSchema === undefined ? zodSchema(spec.inputSchema) : jsonSchema<unknown>(spec.jsonSchema),
    });
  }
  return set;
}

type ProviderKind = ProviderConfig['kind'];

export function toModelMessages(messages: ChatMessage[], kind: ProviderKind): ModelMessage[] {
  return messages.flatMap((message) => toModelMessage(message, kind));
}

// OpenAI-compatible servers reject images inside tool messages, so their images follow as a user message.
function imagesInline(kind: ProviderKind): boolean {
  return kind !== 'openai_compatible';
}

function toModelMessage(message: ChatMessage, kind: ProviderKind): ModelMessage[] {
  if (message.role === 'tool') {
    const inline = imagesInline(kind);
    const tool: ModelMessage = {
      role: 'tool',
      content: message.results.map((result) => ({
        type: 'tool-result',
        toolCallId: result.id,
        toolName: result.name,
        output: inline ? toToolResultOutput(result) : toPlainToolResultOutput(result),
      })),
    };
    const trailing = inline ? [] : trailingImages(message.results);
    return trailing.length === 0 ? [tool] : [tool, { role: 'user', content: trailing }];
  }
  if ('parts' in message) {
    return [
      {
        role: 'assistant',
        content: message.parts.map((part) =>
          part.type === 'text'
            ? { type: 'text' as const, text: part.text }
            : { type: 'tool-call' as const, toolCallId: part.id, toolName: part.name, input: part.input },
        ),
      },
    ];
  }
  if (message.role === 'assistant') {
    return [{ role: 'assistant', content: message.content }];
  }
  return [{ role: 'user', content: toUserContent(message) }];
}

function resultImages(result: ChatToolResult): ToolImage[] {
  return result.isError ? [] : (result.images ?? []);
}

function toPlainToolResultOutput(result: ChatToolResult): ToolResultPart['output'] {
  const value = (result.output ?? null) as JSONValue;
  return result.isError ? { type: 'error-json', value } : { type: 'json', value };
}

function toToolResultOutput(result: ChatToolResult): ToolResultPart['output'] {
  const images = resultImages(result);
  if (images.length === 0) return toPlainToolResultOutput(result);
  return {
    type: 'content',
    value: [
      { type: 'text', text: JSON.stringify(result.output ?? null) },
      ...images.map((image) => ({
        type: 'file' as const,
        mediaType: image.mediaType,
        data: { type: 'data' as const, data: image.data },
      })),
    ],
  };
}

function trailingImages(results: ChatToolResult[]): (TextPart | FilePart)[] {
  return results.flatMap((result) => {
    const images = resultImages(result);
    if (images.length === 0) return [];
    return [
      { type: 'text' as const, text: `Image returned by ${result.name} (call ${result.id}):` },
      ...images.map((image) => ({ type: 'file' as const, mediaType: image.mediaType, data: image.data })),
    ];
  });
}

function toUserContent(message: { content: string; attachments: ChatAttachment[] }): (TextPart | FilePart)[] {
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

function toStepFinishReason(reason: FinishReason): StepFinishReason {
  if (reason === 'tool-calls' || reason === 'stop' || reason === 'length') return reason;
  return 'other';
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
