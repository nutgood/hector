export { EmbeddingUnsupportedError, embed } from './embed';
export { type ProviderErrorInfo, streamChat } from './stream-chat';
export { runToolLoop, type ToolLoopEvent, type ToolLoopResult, type ToolLoopStopReason } from './tool-loop';
export type {
  AssistantPart,
  ChatAttachment,
  ChatMessage,
  ChatToolResult,
  ModelRef,
  ProviderConfig,
  StepFinishReason,
  StreamEvent,
  TokenUsage,
  ToolCallRequest,
  ToolResult,
  ToolSpec,
} from './types';
