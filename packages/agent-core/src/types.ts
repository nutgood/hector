import type { JSONSchema7 } from 'ai';
import type { z } from 'zod';

export type ModelRef = { providerId: string; modelId: string };

export type ProviderConfig = {
  id: string;
  kind: 'openai_compatible' | 'openai' | 'anthropic';
  baseUrl: string | null;
  apiKey: string | null;
  fetch?: typeof fetch;
};

export type ChatAttachment = { mediaType: string; data: Uint8Array; name: string };

export type ToolSpec = { name: string; description: string; inputSchema: z.ZodType; jsonSchema?: JSONSchema7 };

export type ToolCallRequest = { id: string; name: string; input: unknown };

export type ToolImage = { mediaType: string; data: string };

export type ToolResult = { output: unknown; isError: boolean; images?: ToolImage[] };

export type ChatToolResult = { id: string; name: string; output: unknown; isError: boolean; images?: ToolImage[] };

export type AssistantPart =
  | { type: 'text'; text: string }
  | { type: 'tool-call'; id: string; name: string; input: unknown };

export type ChatMessage =
  | { role: 'user' | 'assistant'; content: string; attachments: ChatAttachment[] }
  | { role: 'assistant'; parts: AssistantPart[] }
  | { role: 'tool'; results: ChatToolResult[] };

export type TokenUsage = { inputTokens: number | null; outputTokens: number | null };

export type StepFinishReason = 'tool-calls' | 'stop' | 'length' | 'other';

export type StreamEvent =
  | { type: 'start'; model: string }
  | { type: 'delta'; text: string }
  | { type: 'tool-call'; id: string; name: string; input: unknown }
  | { type: 'tool-error'; id: string }
  | { type: 'step-finish'; reason: StepFinishReason; usage: TokenUsage }
  | { type: 'finish'; model: string; usage: TokenUsage }
  | { type: 'error'; message: string };
