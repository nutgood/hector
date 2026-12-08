import { type ProviderErrorInfo, streamChat } from './stream-chat';
import type {
  AssistantPart,
  ChatMessage,
  ChatToolResult,
  ModelRef,
  ProviderConfig,
  StreamEvent,
  TokenUsage,
  ToolCallRequest,
  ToolImage,
  ToolResult,
  ToolSpec,
} from './types';

export type ToolLoopEvent =
  | StreamEvent
  | { type: 'tool-result'; id: string; name: string; output: unknown; isError: boolean; images?: ToolImage[] };

export type ToolLoopStopReason = 'stop' | 'max-steps' | 'error' | 'aborted';

export type ToolLoopResult = {
  messages: ChatMessage[];
  finalModel: string | null;
  usage: TokenUsage;
  stopReason: ToolLoopStopReason;
};

export async function runToolLoop(input: {
  chain: ModelRef[];
  providers: Map<string, ProviderConfig>;
  system: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  toolChoice?: 'none';
  executeTool: (call: ToolCallRequest) => Promise<ToolResult>;
  maxSteps: number;
  signal: AbortSignal;
  fetch?: typeof fetch;
  onEvent: (event: ToolLoopEvent) => void;
  onProviderError?: (info: ProviderErrorInfo) => void;
}): Promise<ToolLoopResult> {
  const messages = [...input.messages];
  let chain = input.chain;
  let usage: TokenUsage = { inputTokens: null, outputTokens: null };
  let finalModel: string | null = null;
  const done = (stopReason: ToolLoopStopReason): ToolLoopResult => ({
    messages,
    finalModel,
    usage,
    stopReason,
  });
  for (let step = 1; step <= input.maxSteps; step += 1) {
    if (input.signal.aborted) return done('aborted');
    const parts: AssistantPart[] = [];
    const calls: ToolCallRequest[] = [];
    const invalidCalls = new Set<string>();
    let failed = false;
    let finished = false;
    for await (const event of streamChat({
      chain,
      providers: input.providers,
      system: input.system,
      messages,
      signal: input.signal,
      tools: input.tools,
      toolChoice: input.toolChoice,
      fetch: input.fetch,
      onProviderError: input.onProviderError,
    })) {
      input.onEvent(event);
      if (event.type === 'start') {
        finalModel = event.model;
        const chosen = input.chain.find((ref) => `${ref.providerId}/${ref.modelId}` === event.model);
        if (chosen !== undefined) chain = [chosen];
      } else if (event.type === 'delta') {
        const previous = parts.at(-1);
        if (previous?.type === 'text') previous.text += event.text;
        else parts.push({ type: 'text', text: event.text });
      } else if (event.type === 'tool-call') {
        calls.push({ id: event.id, name: event.name, input: event.input });
        parts.push(event);
      } else if (event.type === 'tool-error') {
        invalidCalls.add(event.id);
      } else if (event.type === 'finish') {
        finished = true;
        finalModel = event.model;
        usage = addUsage(usage, event.usage);
      } else if (event.type === 'error') {
        failed = true;
      }
    }
    if (input.signal.aborted) return done('aborted');
    if (failed) return done('error');
    if (!finished) return done('aborted');
    if (parts.length > 0) messages.push({ role: 'assistant', parts });
    if (calls.length === 0) return done('stop');
    const results: ChatToolResult[] = [];
    for (const call of calls) {
      const result = invalidCalls.has(call.id)
        ? { output: { error: 'Invalid tool input' }, isError: true }
        : await input.executeTool(call);
      const images = result.images === undefined || result.images.length === 0 ? {} : { images: result.images };
      results.push({ id: call.id, name: call.name, output: result.output, isError: result.isError, ...images });
      input.onEvent({
        type: 'tool-result',
        id: call.id,
        name: call.name,
        output: result.output,
        isError: result.isError,
        ...images,
      });
    }
    messages.push({ role: 'tool', results });
    if (input.signal.aborted) return done('aborted');
    if (step === input.maxSteps) return done('max-steps');
  }
  return done('max-steps');
}

function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens === null && b.inputTokens === null ? null : (a.inputTokens ?? 0) + (b.inputTokens ?? 0),
    outputTokens:
      a.outputTokens === null && b.outputTokens === null ? null : (a.outputTokens ?? 0) + (b.outputTokens ?? 0),
  };
}
