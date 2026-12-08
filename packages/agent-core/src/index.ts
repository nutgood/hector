export { EmbeddingUnsupportedError, embed } from './embed';
export {
  callRemoteMcpTool,
  type FetchLike,
  listRemoteMcpTools,
  type McpToolInfo,
  type RemoteMcpOptions,
} from './mcp';
export { type CompletionProbeResult, probeCompletion } from './providers';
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
  ToolImage,
  ToolResult,
  ToolSpec,
} from './types';
