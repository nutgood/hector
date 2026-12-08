import { afterAll, expect, test } from 'bun:test';
import { z } from 'zod';
import { languageModel } from './providers';
import { type ProviderErrorInfo, streamChat, toModelMessages } from './stream-chat';
import { startMockModelServer } from './test-mock-server';
import type { ChatAttachment, ChatMessage, ModelRef, ProviderConfig, StreamEvent } from './types';

const mock = startMockModelServer();

afterAll(() => {
  mock.stop();
});

type WirePart = {
  type: string;
  text?: string;
  image_url?: { url: string };
  file?: { filename?: string; file_data?: string };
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

function userMessage(content: string, attachments: ChatAttachment[] = []): ChatMessage {
  return { role: 'user', content, attachments };
}

async function collect(
  chain: ModelRef[],
  options: {
    providers?: Map<string, ProviderConfig>;
    messages?: ChatMessage[];
    signal?: AbortSignal;
    fetch?: typeof fetch;
    onProviderError?: (info: ProviderErrorInfo) => void;
  } = {},
): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const event of streamChat({
    chain,
    providers: options.providers ?? providerMap(),
    system: 'You are a helpful assistant.',
    messages: options.messages ?? [userMessage('hello')],
    signal: options.signal ?? new AbortController().signal,
    fetch: options.fetch,
    onProviderError: options.onProviderError,
  })) {
    events.push(event);
  }
  return events;
}

async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition timed out');
    await Bun.sleep(10);
  }
}

test('streams deltas in order and finishes with usage and model', async () => {
  mock.setScript('happy-model', { deltas: ['Hel', 'lo ', 'there'], usage: { input: 11, output: 7 } });
  const events = await collect([ref('happy-model')]);
  expect(events).toEqual([
    { type: 'start', model: 'srv/happy-model' },
    { type: 'delta', text: 'Hel' },
    { type: 'delta', text: 'lo ' },
    { type: 'delta', text: 'there' },
    { type: 'finish', model: 'srv/happy-model', usage: { inputTokens: 11, outputTokens: 7 } },
  ]);
  expect(mock.requestCount('happy-model')).toBe(1);
});

test('falls back to the next ref when the first fails before the first delta', async () => {
  mock.setScript('first-500', { deltas: [], status: 500 });
  mock.setScript('second-answers', { deltas: ['from second'], usage: { input: 3, output: 2 } });
  const events = await collect([ref('first-500'), ref('second-answers')]);
  expect(events).toEqual([
    { type: 'start', model: 'srv/second-answers' },
    { type: 'delta', text: 'from second' },
    { type: 'finish', model: 'srv/second-answers', usage: { inputTokens: 3, outputTokens: 2 } },
  ]);
  expect(mock.requestCount('first-500')).toBe(1);
  expect(mock.requestCount('second-answers')).toBe(1);
});

test('errors without fallback when the stream fails after the first delta', async () => {
  mock.setScript('dies-midway', { deltas: ['partial ', 'never seen'], errorAfter: 1, chunkDelayMs: 20 });
  mock.setScript('backup-unused', { deltas: ['should not run'] });
  const events = await collect([ref('dies-midway'), ref('backup-unused')]);
  expect(events.length).toBe(3);
  expect(events.slice(0, 2)).toEqual([
    { type: 'start', model: 'srv/dies-midway' },
    { type: 'delta', text: 'partial ' },
  ]);
  expect(events[2]).toEqual({ type: 'error', message: 'The model provider returned an error' });
  expect(mock.requestCount('dies-midway')).toBe(1);
  expect(mock.requestCount('backup-unused')).toBe(0);
});

test('emits a single fixed error when every ref fails', async () => {
  mock.setScript('bad-a', { deltas: [], status: 500, errorBody: 'boom '.repeat(200) });
  mock.setScript('bad-b', { deltas: [], status: 503 });
  const events = await collect([ref('bad-a'), ref('bad-b')]);
  expect(events).toEqual([{ type: 'error', message: 'The model provider returned an error' }]);
  expect(mock.requestCount('bad-a')).toBe(1);
  expect(mock.requestCount('bad-b')).toBe(1);
});

test('keeps provider error details out of the events and reports them through onProviderError', async () => {
  mock.setScript('unauthorized', { deltas: [], status: 401, errorBody: 'invalid api key sk-secret-123' });
  const infos: ProviderErrorInfo[] = [];
  const events = await collect([ref('unauthorized')], {
    onProviderError: (info) => {
      infos.push(info);
    },
  });
  expect(events).toEqual([{ type: 'error', message: 'The model provider returned an error' }]);
  expect(infos).toEqual([{ model: 'srv/unauthorized', status: 401, name: 'AI_APICallError' }]);
});

test('skips refs whose provider is missing', async () => {
  mock.setScript('after-ghost', { deltas: ['ok'] });
  const events = await collect([{ providerId: 'ghost', modelId: 'ghost-model' }, ref('after-ghost')]);
  expect(events).toEqual([
    { type: 'start', model: 'srv/after-ghost' },
    { type: 'delta', text: 'ok' },
    { type: 'finish', model: 'srv/after-ghost', usage: { inputTokens: null, outputTokens: null } },
  ]);
  expect(mock.requestCount('ghost-model')).toBe(0);
});

test('ends with an error when the chain is exhausted without output', async () => {
  mock.setScript('silent', { deltas: [] });
  const cases: [string, ModelRef[]][] = [
    ['an empty chain', []],
    ['only missing providers', [{ providerId: 'ghost', modelId: 'ghost-model' }]],
    ['models that stream no text', [ref('silent')]],
  ];
  for (const [name, chain] of cases) {
    const events = await collect(chain);
    expect([name, events]).toEqual([name, [{ type: 'error', message: 'No model produced a response' }]]);
  }
});

test('aborts mid-stream without finish, error or fallback', async () => {
  mock.setScript('endless', {
    deltas: Array.from({ length: 40 }, (_unused, index) => `tick${index} `),
    chunkDelayMs: 15,
  });
  const controller = new AbortController();
  const events: StreamEvent[] = [];
  for await (const event of streamChat({
    chain: [ref('endless'), ref('after-abort')],
    providers: providerMap(),
    system: 'You are a helpful assistant.',
    messages: [userMessage('go')],
    signal: controller.signal,
  })) {
    events.push(event);
    if (event.type === 'delta') controller.abort();
  }
  expect(events[0]?.type).toBe('start');
  expect(events.some((event) => event.type === 'delta')).toBe(true);
  expect(events.some((event) => event.type === 'finish' || event.type === 'error')).toBe(false);
  expect(mock.requestCount('after-abort')).toBe(0);
  await until(() => mock.disconnectCount('endless') > 0);
});

test('sends every attachment as a file part with its image or document media type', async () => {
  mock.setScript('vision', { deltas: ['seen'] });
  const png: ChatAttachment = { mediaType: 'image/png', data: Uint8Array.from([1, 2, 3]), name: 'shot.png' };
  const pdf: ChatAttachment = {
    mediaType: 'application/pdf',
    data: Uint8Array.from([37, 80]),
    name: 'paper.pdf',
  };
  await collect([ref('vision')], { messages: [userMessage('look', [png, pdf])] });
  const body = mock.requestBody('vision', 0);
  expect(body.stream_options).toEqual({ include_usage: true });
  const messages = body.messages as { role: string; content: unknown }[];
  expect(messages[0]?.role).toBe('system');
  expect(messages[0]?.content).toBe('You are a helpful assistant.');
  expect(messages[1]?.role).toBe('user');
  const parts = messages[1]?.content as WirePart[];
  expect(parts[0]).toEqual({ type: 'text', text: 'look' });
  expect(parts[1]?.image_url?.url).toBe('data:image/png;base64,AQID');
  expect(parts[2]?.file).toEqual({ filename: 'paper.pdf', file_data: 'data:application/pdf;base64,JVA=' });
});

const screenshotTurn: ChatMessage[] = [
  userMessage('what does the page look like?'),
  { role: 'assistant', parts: [{ type: 'tool-call', id: 'c1', name: 'browser_take_screenshot', input: {} }] },
  {
    role: 'tool',
    results: [
      {
        id: 'c1',
        name: 'browser_take_screenshot',
        output: { text: 'Took the screenshot' },
        isError: false,
        images: [{ mediaType: 'image/jpeg', data: '/9j/AAAA' }],
      },
    ],
  },
];

test('sends tool images to an openai-compatible model as a user image after the tool message', async () => {
  mock.setScript('vision-tools', { deltas: ['a login form'] });
  await collect([ref('vision-tools')], { messages: screenshotTurn });
  const messages = mock.requestBody('vision-tools', 0).messages as { role: string; content: unknown }[];
  expect(messages.map((message) => message.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user']);
  expect(messages[3]?.content).toBe('{"text":"Took the screenshot"}');
  const parts = messages[4]?.content as WirePart[];
  expect(parts[0]).toEqual({ type: 'text', text: 'Image returned by browser_take_screenshot (call c1):' });
  expect(parts[1]?.image_url?.url).toBe('data:image/jpeg;base64,/9j/AAAA');
});

const inlineKinds: ProviderConfig['kind'][] = ['anthropic', 'openai'];
for (const kind of inlineKinds) {
  test(`keeps tool images inside the tool result for ${kind}`, () => {
    const messages = toModelMessages(screenshotTurn, kind);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool']);
    expect(messages[2]).toEqual({
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'c1',
          toolName: 'browser_take_screenshot',
          output: {
            type: 'content',
            value: [
              { type: 'text', text: '{"text":"Took the screenshot"}' },
              { type: 'file', mediaType: 'image/jpeg', data: { type: 'data', data: '/9j/AAAA' } },
            ],
          },
        },
      ],
    });
  });
}

test('drops images from failed tool results', () => {
  const failed = screenshotTurn.map((message) =>
    message.role === 'tool' ? { ...message, results: message.results.map((r) => ({ ...r, isError: true })) } : message,
  );
  expect(toModelMessages(failed, 'openai_compatible').map((message) => message.role)).toEqual([
    'user',
    'assistant',
    'tool',
  ]);
  expect(toModelMessages(failed, 'anthropic')[2]).toMatchObject({
    content: [{ output: { type: 'error-json', value: { text: 'Took the screenshot' } } }],
  });
});

test('uses a custom fetch for provider requests', async () => {
  mock.setScript('counted', { deltas: ['counted'] });
  let calls = 0;
  const countingFetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      calls += 1;
      return fetch(input, init);
    },
    { preconnect: fetch.preconnect },
  );
  const events = await collect([ref('counted')], { fetch: countingFetch });
  expect(calls).toBe(1);
  expect(events.at(-1)?.type).toBe('finish');
});

test('builds an anthropic model without any network call', async () => {
  const forbiddenFetch = Object.assign(
    () => {
      throw new Error('network must not be used');
    },
    { preconnect: fetch.preconnect },
  );
  const model = languageModel(
    { id: 'claude', kind: 'anthropic', baseUrl: null, apiKey: 'offline' },
    'claude-sonnet-4-5',
    forbiddenFetch,
  );
  if (typeof model === 'string') throw new Error('expected a constructed model, got a model id');
  expect(model.provider.startsWith('anthropic')).toBe(true);
});

test('offers a raw JSON schema to the model verbatim and converts zod schemas otherwise', async () => {
  mock.setScript('schema-model', { deltas: ['ok'] });
  const raw = {
    type: 'object' as const,
    properties: { path: { type: 'string' as const, description: 'where' } },
    required: ['path'],
    additionalProperties: false,
  };
  for await (const _event of streamChat({
    chain: [ref('schema-model')],
    providers: providerMap(),
    system: 'sys',
    messages: [userMessage('hi')],
    signal: new AbortController().signal,
    tools: [
      { name: 'raw_tool', description: 'raw', inputSchema: z.record(z.string(), z.unknown()), jsonSchema: raw },
      { name: 'zod_tool', description: 'zod', inputSchema: z.object({ count: z.number() }) },
    ],
  })) {
  }
  const body = mock.requestBody('schema-model', 0) as {
    tools: { function: { name: string; parameters: Record<string, unknown> } }[];
  };
  const parameters = Object.fromEntries(body.tools.map((tool) => [tool.function.name, tool.function.parameters]));
  expect(parameters.raw_tool).toEqual(raw);
  expect(parameters.zod_tool).toMatchObject({ type: 'object', properties: { count: { type: 'number' } } });
});
