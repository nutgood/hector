import { afterAll, expect, test } from 'bun:test';
import { z } from 'zod';
import { streamChat } from './stream-chat';
import { startMockModelServer } from './test-mock-server';
import { runToolLoop, type ToolLoopEvent } from './tool-loop';
import type { ChatMessage, ModelRef, ProviderConfig, StreamEvent, ToolCallRequest, ToolSpec } from './types';

const mock = startMockModelServer();

afterAll(() => {
  mock.stop();
});

const readNote: ToolSpec = {
  name: 'read_note',
  description: 'Read a memory note by path',
  inputSchema: z.object({ path: z.string() }),
};

type WireMessage = {
  role: string;
  content: unknown;
  tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[];
  tool_call_id?: string;
};

type WireTool = {
  function?: { name?: string; parameters?: { properties?: Record<string, { type?: string }> } };
};

function providerConfig(id: string): ProviderConfig {
  return { id, kind: 'openai_compatible', baseUrl: `${mock.baseUrl}/v1`, apiKey: 'test-key' };
}

function providerMap(): Map<string, ProviderConfig> {
  return new Map([['srv', providerConfig('srv')]]);
}

function ref(modelId: string): ModelRef {
  return { providerId: 'srv', modelId };
}

function userMessage(content: string): ChatMessage {
  return { role: 'user', content, attachments: [] };
}

mock.setScript('tool-then-text', {
  deltas: [],
  usage: { input: 5, output: 2 },
  steps: [
    { toolCalls: [{ id: 'call-1', name: 'read_note', args: ['{"path":', '"notes/a.md"}'] }] },
    { deltas: ['based on the ', 'note'] },
  ],
});

mock.setScript('always-tool', {
  deltas: [],
  steps: [{ toolCalls: [{ id: 'call-loop', name: 'read_note', args: ['{"path":"loop.md"}'] }] }],
});

mock.setScript('error-tool', {
  deltas: [],
  steps: [
    { toolCalls: [{ id: 'call-err', name: 'read_note', args: ['{"path":"missing.md"}'] }] },
    { deltas: ['sorry'] },
  ],
});

mock.setScript('schema-probe', {
  deltas: [],
  steps: [{ toolCalls: [{ id: 'call-schema', name: 'read_note', args: ['{"path":"p.md"}'] }] }],
});

mock.setScript('loop-endless', {
  deltas: Array.from({ length: 40 }, (_unused, index) => `tick${index} `),
  chunkDelayMs: 10,
});

test('streamChat emits a tool-call event with the parsed input and ends the step', async () => {
  const events: StreamEvent[] = [];
  for await (const event of streamChat({
    chain: [ref('schema-probe')],
    providers: providerMap(),
    system: 'You are a helpful assistant.',
    messages: [userMessage('note?')],
    signal: new AbortController().signal,
    tools: [readNote],
  })) {
    events.push(event);
  }
  expect(events).toEqual([
    { type: 'start', model: 'srv/schema-probe' },
    { type: 'tool-call', id: 'call-schema', name: 'read_note', input: { path: 'p.md' } },
    { type: 'step-finish', reason: 'tool-calls', usage: { inputTokens: null, outputTokens: null } },
    { type: 'finish', model: 'srv/schema-probe', usage: { inputTokens: null, outputTokens: null } },
  ]);
});

test('the tool input schema reaches the mock request as JSON Schema', async () => {
  const wireTools = mock.requestBody('schema-probe', 0).tools as WireTool[];
  expect(wireTools[0]?.function?.name).toBe('read_note');
  expect(wireTools[0]?.function?.parameters?.properties?.path?.type).toBe('string');
});

mock.setScript('tool-choice-probe', { deltas: ['summary'] });

test('toolChoice none keeps the tools on the request but forbids calling them', async () => {
  const result = await runToolLoop({
    chain: [ref('tool-choice-probe')],
    providers: providerMap(),
    system: 'Write it up.',
    messages: [userMessage('wrap up')],
    tools: [readNote],
    toolChoice: 'none',
    executeTool: async () => ({ output: null, isError: true }),
    maxSteps: 1,
    signal: new AbortController().signal,
    onEvent: () => undefined,
  });
  expect(result.stopReason).toBe('stop');
  const body = mock.requestBody('tool-choice-probe', 0);
  expect(body.tool_choice).toBe('none');
  expect((body.tools as WireTool[])[0]?.function?.name).toBe('read_note');
});

test('runToolLoop executes the tool, feeds the result back, and persists the parts', async () => {
  const executed: ToolCallRequest[] = [];
  const events: ToolLoopEvent[] = [];
  const result = await runToolLoop({
    chain: [ref('tool-then-text')],
    providers: providerMap(),
    system: 'You are a helpful assistant.',
    messages: [userMessage('note?')],
    tools: [readNote],
    executeTool: async (call) => {
      executed.push(call);
      return { output: { content: 'a note' }, isError: false };
    },
    maxSteps: 4,
    signal: new AbortController().signal,
    onEvent: (event) => {
      events.push(event);
    },
  });
  expect(executed).toEqual([{ id: 'call-1', name: 'read_note', input: { path: 'notes/a.md' } }]);
  expect(result.stopReason).toBe('stop');
  expect(result.finalModel).toBe('srv/tool-then-text');
  expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 4 });
  expect(mock.requestCount('tool-then-text')).toBe(2);

  const wire = mock.requestBody('tool-then-text', 1).messages as WireMessage[];
  const assistant = wire.find((message) => message.role === 'assistant');
  expect(assistant?.tool_calls?.[0]?.id).toBe('call-1');
  expect(assistant?.tool_calls?.[0]?.function?.name).toBe('read_note');
  expect(JSON.parse(String(assistant?.tool_calls?.[0]?.function?.arguments))).toEqual({ path: 'notes/a.md' });
  const toolResult = wire.find((message) => message.role === 'tool');
  expect(toolResult?.tool_call_id).toBe('call-1');
  expect(JSON.parse(String(toolResult?.content))).toEqual({ content: 'a note' });

  expect(result.messages).toEqual([
    userMessage('note?'),
    {
      role: 'assistant',
      parts: [{ type: 'tool-call', id: 'call-1', name: 'read_note', input: { path: 'notes/a.md' } }],
    },
    {
      role: 'tool',
      results: [{ id: 'call-1', name: 'read_note', output: { content: 'a note' }, isError: false }],
    },
    { role: 'assistant', parts: [{ type: 'text', text: 'based on the note' }] },
  ]);
  expect(events.filter((event) => event.type === 'tool-result')).toEqual([
    { type: 'tool-result', id: 'call-1', name: 'read_note', output: { content: 'a note' }, isError: false },
  ]);
});

test('runToolLoop stops at maxSteps when the model keeps calling tools', async () => {
  let executed = 0;
  const result = await runToolLoop({
    chain: [ref('always-tool')],
    providers: providerMap(),
    system: 'You are a helpful assistant.',
    messages: [userMessage('go')],
    tools: [readNote],
    executeTool: async () => {
      executed += 1;
      return { output: { ok: true }, isError: false };
    },
    maxSteps: 2,
    signal: new AbortController().signal,
    onEvent: () => {},
  });
  expect(result.stopReason).toBe('max-steps');
  expect(executed).toBe(2);
  expect(mock.requestCount('always-tool')).toBe(2);
  expect(result.messages.length).toBe(5);
  expect(result.messages[4]).toEqual({
    role: 'tool',
    results: [{ id: 'call-loop', name: 'read_note', output: { ok: true }, isError: false }],
  });
});

test('an error tool result is passed back to the model', async () => {
  const result = await runToolLoop({
    chain: [ref('error-tool')],
    providers: providerMap(),
    system: 'You are a helpful assistant.',
    messages: [userMessage('read it')],
    tools: [readNote],
    executeTool: async () => ({ output: { error: 'no such file' }, isError: true }),
    maxSteps: 4,
    signal: new AbortController().signal,
    onEvent: () => {},
  });
  expect(result.stopReason).toBe('stop');
  const wire = mock.requestBody('error-tool', 1).messages as WireMessage[];
  const toolResult = wire.find((message) => message.role === 'tool');
  expect(String(toolResult?.content)).toContain('no such file');
  const toolMessage = result.messages[2];
  expect(toolMessage?.role).toBe('tool');
  if (toolMessage?.role === 'tool') {
    expect(toolMessage.results[0]).toEqual({
      id: 'call-err',
      name: 'read_note',
      output: { error: 'no such file' },
      isError: true,
    });
  }
});

test('runToolLoop reports aborted when the signal fires mid-step', async () => {
  const controller = new AbortController();
  const result = await runToolLoop({
    chain: [ref('loop-endless')],
    providers: providerMap(),
    system: 'You are a helpful assistant.',
    messages: [userMessage('go')],
    executeTool: async () => ({ output: {}, isError: false }),
    maxSteps: 4,
    signal: controller.signal,
    onEvent: (event) => {
      if (event.type === 'delta') controller.abort();
    },
  });
  expect(result.stopReason).toBe('aborted');
  expect(result.messages.length).toBe(1);
});
