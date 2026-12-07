export type ModelRef = { providerId: string; modelId: string };

export type ProviderConfig = {
  id: string;
  kind: 'openai_compatible' | 'openai' | 'anthropic';
  baseUrl: string | null;
  apiKey: string | null;
};

export type ChatAttachment = { mediaType: string; data: Uint8Array; name: string };

export type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  attachments: ChatAttachment[];
};

export type TokenUsage = { inputTokens: number | null; outputTokens: number | null };

export type StreamEvent =
  | { type: 'start'; model: string }
  | { type: 'delta'; text: string }
  | { type: 'finish'; model: string; usage: TokenUsage }
  | { type: 'error'; message: string };
