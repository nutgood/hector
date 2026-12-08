import { afterEach, expect, test } from 'bun:test';
import type { StreamEvent } from '@hector/protocol';
import type { TokenPair, TokenStore } from './api';
import { createApi } from './api';
import {
  attachmentDataUrl,
  decodeBase64,
  downloadAttachment,
  encodeBase64,
  parseSseChunks,
  sendMessage,
  uploadAttachment,
} from './chat-api';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const threadId = '2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11';
const deviceId = '7d9c0e4f-9a3b-4e0a-8f3c-1b6d5a2c9e77';
const stamp = '2026-12-07T10:00:00.000Z';

const startFrame = 'data: {"type":"start","model":"p/m"}\n\n';
const startEvent: StreamEvent = { type: 'start', model: 'p/m' };
const finishFrame = 'data: {"type":"finish","model":"p/m","usage":{"inputTokens":1,"outputTokens":2}}\n\n';
const finishEvent: StreamEvent = {
  type: 'finish',
  model: 'p/m',
  usage: { inputTokens: 1, outputTokens: 2 },
};

function makeStore(initial: TokenPair | null): { store: TokenStore; state: { tokens: TokenPair | null } } {
  const state: { tokens: TokenPair | null } = { tokens: initial };
  return {
    state,
    store: {
      load: async () => state.tokens,
      save: async (tokens) => {
        state.tokens = tokens;
      },
    },
  };
}

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function collect(chunks: string[]): { events: StreamEvent[]; rest: string } {
  let rest = '';
  const events: StreamEvent[] = [];
  for (const chunk of chunks) {
    const parsed = parseSseChunks(rest + chunk);
    events.push(...parsed.events);
    rest = parsed.rest;
  }
  return { events, rest };
}

const sseCases: { name: string; chunks: string[]; events: StreamEvent[]; rest: string }[] = [
  { name: 'a single frame', chunks: [startFrame], events: [startEvent], rest: '' },
  {
    name: 'multiple events in one chunk',
    chunks: [startFrame + 'data: {"type":"delta","text":"a"}\n\ndata: {"type":"delta","text":"b"}\n\n'],
    events: [startEvent, { type: 'delta', text: 'a' }, { type: 'delta', text: 'b' }],
    rest: '',
  },
  {
    name: 'an event split across chunk boundaries',
    chunks: ['data: {"type":"del', 'ta","text":"hello"}\n\n'],
    events: [{ type: 'delta', text: 'hello' }],
    rest: '',
  },
  {
    name: 'a frame boundary split across chunks',
    chunks: ['data: {"type":"delta","text":"a"}\n', '\ndata: {"type":"delta","text":"b"}\n\n'],
    events: [
      { type: 'delta', text: 'a' },
      { type: 'delta', text: 'b' },
    ],
    rest: '',
  },
  {
    name: 'carriage returns in frame boundaries',
    chunks: ['data: {"type":"delta","text":"a"}\r\n\r\n'],
    events: [{ type: 'delta', text: 'a' }],
    rest: '',
  },
  {
    name: 'malformed lines are ignored',
    chunks: [`event: ping\ndata: not-json\n\n${'data: {"type":"bogus"}\n\n'}${startFrame}`],
    events: [startEvent],
    rest: '',
  },
  {
    name: 'rest is carried over',
    chunks: ['data: {"type":"delta","text":"x"}\n'],
    events: [],
    rest: 'data: {"type":"delta","text":"x"}\n',
  },
];

for (const tc of sseCases) {
  test(`parseSseChunks handles ${tc.name}`, () => {
    expect(collect(tc.chunks)).toEqual({ events: tc.events, rest: tc.rest });
  });
}

test('parseSseChunks ignores a truncated data line in the rest', () => {
  expect(parseSseChunks('data: {"type":"del')).toEqual({ events: [], rest: 'data: {"type":"del' });
});

test('decodeBase64 decodes bytes', () => {
  expect(Array.from(decodeBase64('aGVsbG8='))).toEqual([104, 101, 108, 108, 111]);
});

function streamBody(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

function sseResponse(chunks: string[]): Response {
  return new Response(streamBody(chunks), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function nativeClient(store: TokenStore) {
  return createApi({ baseUrl: 'http://api.test', mode: 'native', tokenStore: store });
}

test('sendMessage streams parsed events with the bearer token', async () => {
  const calls: { url: string; authorization: string | null; body: string | null }[] = [];
  globalThis.fetch = (async (input: URL | Request | string, init?: RequestInit) => {
    calls.push({
      url: String(input),
      authorization: new Headers(init?.headers).get('authorization'),
      body: init?.body === undefined || init?.body === null ? null : String(init.body),
    });
    return sseResponse([startFrame + 'data: {"type":"del', 'ta","text":"hel', 'lo"}\n\n', finishFrame]);
  }) as typeof fetch;
  const { store } = makeStore({ accessToken: 'hct_a_native', refreshToken: 'hct_r_native' });
  const events: StreamEvent[] = [];

  await sendMessage(nativeClient(store), threadId, { content: 'hi', attachmentIds: [] }, (event) => {
    events.push(event);
  });

  expect(calls[0]?.url).toBe(`http://api.test/api/v1/threads/${threadId}/messages`);
  expect(calls[0]?.authorization).toBe('Bearer hct_a_native');
  expect(calls[0]?.body).toBe('{"content":"hi","attachmentIds":[]}');
  expect(events).toEqual([startEvent, { type: 'delta', text: 'hello' }, finishEvent]);
});

test('sendMessage refreshes and retries once on session_expired before the stream', async () => {
  const authorizations: (string | null)[] = [];
  let messageCalls = 0;
  globalThis.fetch = (async (input: URL | Request | string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/v1/auth/refresh')) {
      return json(200, {
        session: {
          deviceId,
          accessExpiresAt: stamp,
          refreshExpiresAt: stamp,
          accessToken: 'hct_a_second',
          refreshToken: 'hct_r_second',
        },
      });
    }
    messageCalls += 1;
    authorizations.push(new Headers(init?.headers).get('authorization'));
    if (messageCalls === 1) {
      return json(401, { error: { code: 'session_expired', message: 'expired', requestId: 'req-1' } });
    }
    return sseResponse([startFrame, finishFrame]);
  }) as typeof fetch;
  const { store, state } = makeStore({ accessToken: 'hct_a_first', refreshToken: 'hct_r_first' });
  const events: StreamEvent[] = [];

  await sendMessage(nativeClient(store), threadId, { content: 'hi', attachmentIds: [] }, (event) => {
    events.push(event);
  });

  expect(messageCalls).toBe(2);
  expect(authorizations).toEqual(['Bearer hct_a_first', 'Bearer hct_a_second']);
  expect(events).toEqual([startEvent, finishEvent]);
  expect(state.tokens).toEqual({ accessToken: 'hct_a_second', refreshToken: 'hct_r_second' });
});

test('sendMessage throws a non-refreshable api error', async () => {
  globalThis.fetch = (async () =>
    json(429, {
      error: { code: 'too_many_turns', message: 'limit reached', requestId: 'req-1' },
    })) as unknown as typeof fetch;
  const { store } = makeStore({ accessToken: 'hct_a', refreshToken: 'hct_r' });

  await expect(
    sendMessage(nativeClient(store), threadId, { content: 'hi', attachmentIds: [] }, () => {}),
  ).rejects.toThrow('limit reached');
});

test('sendMessage falls back to the finished text when the body reader is missing', async () => {
  globalThis.fetch = (async () => {
    const response = new Response(startFrame + finishFrame, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
    Object.defineProperty(response, 'body', { value: undefined });
    return response;
  }) as unknown as typeof fetch;
  const { store } = makeStore({ accessToken: 'hct_a', refreshToken: 'hct_r' });
  const events: StreamEvent[] = [];

  await sendMessage(nativeClient(store), threadId, { content: 'hi', attachmentIds: [] }, (event) => {
    events.push(event);
  });

  expect(events).toEqual([startEvent, finishEvent]);
});

test('sendMessage streams through the injected native fetch', async () => {
  globalThis.fetch = (async () => {
    throw new Error('the global fetch must not be used when a native fetch is injected');
  }) as unknown as typeof fetch;
  const calls: { url: string; authorization: string | null }[] = [];
  const { store } = makeStore({ accessToken: 'hct_a_native', refreshToken: 'hct_r_native' });
  const client = createApi({
    baseUrl: 'http://api.test',
    mode: 'native',
    tokenStore: store,
    fetchImpl: async (input, init) => {
      calls.push({ url: input, authorization: new Headers(init.headers).get('authorization') });
      return sseResponse([startFrame, finishFrame]);
    },
  });
  const events: StreamEvent[] = [];

  await sendMessage(client, threadId, { content: 'hi', attachmentIds: [] }, (event) => {
    events.push(event);
  });

  expect(calls).toEqual([
    { url: `http://api.test/api/v1/threads/${threadId}/messages`, authorization: 'Bearer hct_a_native' },
  ]);
  expect(events).toEqual([startEvent, finishEvent]);
});

test('uploadAttachment posts the file as multipart form data', async () => {
  const calls: { url: string; method: string | undefined; form: FormData | null }[] = [];
  globalThis.fetch = (async (input: URL | Request | string, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method,
      form: init?.body instanceof FormData ? init.body : null,
    });
    return json(201, {
      attachment: { id: deviceId, name: 'notes.txt', mediaType: 'text/plain', size: 5 },
    });
  }) as typeof fetch;
  const { store } = makeStore({ accessToken: 'hct_a', refreshToken: 'hct_r' });

  const attachment = await uploadAttachment(nativeClient(store), {
    name: 'notes.txt',
    mediaType: 'text/plain',
    data: decodeBase64('aGVsbG8='),
  });

  expect(calls[0]?.url).toBe('http://api.test/api/v1/attachments');
  expect(calls[0]?.method).toBe('POST');
  const file = calls[0]?.form?.get('file');
  expect(file).toBeInstanceOf(File);
  expect((file as File).name).toBe('notes.txt');
  expect((file as File).type.split(';')[0]).toBe('text/plain');
  expect(attachment.name).toBe('notes.txt');
});

test('encodeBase64 round-trips bytes, including past one chunk', () => {
  expect(encodeBase64(decodeBase64('aGVsbG8='))).toBe('aGVsbG8=');
  const large = new Uint8Array(0x8000 * 2 + 3).map((_, index) => index % 256);
  expect(Array.from(decodeBase64(encodeBase64(large)))).toEqual(Array.from(large));
});

test('attachmentDataUrl builds a base64 data URL', () => {
  expect(attachmentDataUrl('image/png', decodeBase64('aGVsbG8='))).toBe('data:image/png;base64,aGVsbG8=');
});

test('downloadAttachment fetches the bytes with the bearer token and refreshes an expired session', async () => {
  const calls: { url: string; method: string | undefined; authorization: string | null }[] = [];
  globalThis.fetch = (async (input: URL | Request | string, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, method: init?.method, authorization: headers.get('authorization') });
    if (url.endsWith('/auth/refresh')) {
      return json(200, {
        session: {
          deviceId,
          accessExpiresAt: stamp,
          refreshExpiresAt: stamp,
          accessToken: 'hct_a2',
          refreshToken: 'hct_r2',
        },
      });
    }
    if (headers.get('authorization') === 'Bearer hct_a') {
      return json(401, { error: { code: 'session_expired', message: 'expired', requestId: 'req-2' } });
    }
    return new Response(decodeBase64('aGVsbG8='), { status: 200, headers: { 'content-type': 'image/png' } });
  }) as typeof fetch;
  const { store } = makeStore({ accessToken: 'hct_a', refreshToken: 'hct_r' });

  const bytes = await downloadAttachment(nativeClient(store), deviceId);

  expect(Array.from(bytes)).toEqual([104, 101, 108, 108, 111]);
  expect(
    calls.map((call) => [call.method, call.url.replace('http://api.test/api/v1', ''), call.authorization]),
  ).toEqual([
    ['GET', `/attachments/${deviceId}`, 'Bearer hct_a'],
    ['POST', '/auth/refresh', 'Bearer hct_a'],
    ['GET', `/attachments/${deviceId}`, 'Bearer hct_a2'],
  ]);
});
