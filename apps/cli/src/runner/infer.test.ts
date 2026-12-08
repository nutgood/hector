import { describe, expect, test } from 'bun:test';
import { createPathPolicy, createPathResolver } from '../paths';
import { createDispatcher } from './dispatch';
import { inferTarget, type ModelEndpoint } from './infer';

const omlx: ModelEndpoint = { id: 'qwen', baseUrl: 'http://127.0.0.1:8000/v1' };

describe('inferTarget', () => {
  const allowed: Record<string, [string, string, string]> = {
    'chat completions': ['POST', '/v1/chat/completions', 'http://127.0.0.1:8000/v1/chat/completions'],
    'model list': ['GET', '/v1/models', 'http://127.0.0.1:8000/v1/models'],
    'lowercase method': ['post', '/v1/embeddings', 'http://127.0.0.1:8000/v1/embeddings'],
    'query string kept': ['GET', '/v1/models?limit=2', 'http://127.0.0.1:8000/v1/models?limit=2'],
    'the prefix itself': ['GET', '/v1', 'http://127.0.0.1:8000/v1'],
  };
  for (const [name, [method, path, expected]] of Object.entries(allowed)) {
    test(`allows ${name}`, () => {
      expect(inferTarget([omlx], method, path)?.toString()).toBe(expected);
    });
  }

  const refused: Record<string, [string, string]> = {
    'a path outside the prefix': ['GET', '/admin'],
    'a sibling that shares the prefix text': ['GET', '/v10/models'],
    'the root': ['GET', '/'],
    'dot segments escaping the prefix': ['GET', '/v1/../admin'],
    'encoded dot segments escaping the prefix': ['GET', '/v1/%2e%2e/admin'],
    'a network-path reference': ['GET', '//evil.example/v1/models'],
    'a backslash network-path reference': ['GET', '/\\evil.example/v1/models'],
    'userinfo smuggling': ['GET', '@evil.example/v1/models'],
    'a missing leading slash': ['GET', 'v1/models'],
    'an absolute url': ['GET', 'http://evil.example/v1/models'],
    PUT: ['PUT', '/v1/models'],
    DELETE: ['DELETE', '/v1/models'],
    CONNECT: ['CONNECT', '/v1/models'],
  };
  for (const [name, [method, path]] of Object.entries(refused)) {
    test(`refuses ${name}`, () => {
      expect(inferTarget([omlx], method, path)).toBeNull();
    });
  }

  test('refuses everything when no models are configured', () => {
    expect(inferTarget([], 'GET', '/v1/models')).toBeNull();
  });

  test('a base url without a path allows the whole origin', () => {
    expect(inferTarget([{ id: 'm', baseUrl: 'http://127.0.0.1:9000' }], 'POST', '/api/chat')?.pathname).toBe(
      '/api/chat',
    );
  });

  test('a trailing slash on the base url does not widen it', () => {
    const model = { id: 'm', baseUrl: 'http://127.0.0.1:8000/v1/' };
    expect(inferTarget([model], 'GET', '/v1/models')).not.toBeNull();
    expect(inferTarget([model], 'GET', '/other')).toBeNull();
  });

  const sharedPrefix: ModelEndpoint[] = [
    { id: 'model-a', baseUrl: 'http://127.0.0.1:8000/v1' },
    { id: 'model-b', baseUrl: 'http://127.0.0.1:9000/v1' },
  ];
  const routed: Record<string, [body: string, origin: string | null]> = {
    'model A goes to its endpoint': ['{"model":"model-a"}', 'http://127.0.0.1:8000'],
    'model B goes to its endpoint': ['{"model":"model-b","stream":true}', 'http://127.0.0.1:9000'],
    'an unknown model is refused': ['{"model":"model-c"}', null],
    'a body without a model uses the first matching prefix': ['{}', 'http://127.0.0.1:8000'],
    'a non-json body uses the first matching prefix': ['', 'http://127.0.0.1:8000'],
  };
  for (const [name, [body, origin]] of Object.entries(routed)) {
    test(`routes by requested model: ${name}`, () => {
      expect(inferTarget(sharedPrefix, 'POST', '/v1/chat/completions', body)?.origin ?? null).toBe(origin);
    });
  }

  test('routing by model keeps the prefix restriction', () => {
    expect(inferTarget(sharedPrefix, 'POST', '/admin', '{"model":"model-b"}')).toBeNull();
  });

  test('picks the model whose origin and prefix match', () => {
    const other = { id: 'o', baseUrl: 'http://127.0.0.1:9000/openai' };
    expect(inferTarget([omlx, other], 'GET', '/openai/models')?.origin).toBe('http://127.0.0.1:9000');
  });
});

describe('dispatcher infer', () => {
  const home = '/nonexistent-home';
  const resolver = createPathResolver(createPathPolicy({ allowedDirs: ['/tmp'], home, sandbox: true }), home);

  interface Call {
    url: string;
    init: RequestInit;
  }

  function harness(opts: { capabilities: string[]; response?: () => Response; fail?: boolean; apiKey?: string }) {
    const sent: Record<string, unknown>[] = [];
    const calls: Call[] = [];
    const dispatcher = createDispatcher({
      resolver,
      capabilities: opts.capabilities,
      envAllowlist: [],
      processEnv: {},
      models: [omlx],
      modelsApiKey: opts.apiKey,
      fetcher: async (url, init) => {
        calls.push({ url: url.toString(), init });
        if (opts.fail) throw new TypeError('connection refused');
        return opts.response?.() ?? new Response('{}');
      },
      log: () => undefined,
    });
    const send = (frame: unknown) => {
      if (typeof frame === 'object' && frame !== null) sent.push(Object.fromEntries(Object.entries(frame)));
    };
    return { dispatcher, sent, calls, send };
  }

  const request = (overrides: Record<string, unknown> = {}) => ({
    v: 1,
    id: 'i1',
    type: 'infer',
    method: 'POST',
    path: '/v1/chat/completions',
    headers: { 'content-type': 'application/json' },
    body: '{"model":"qwen"}',
    ...overrides,
  });

  test('without the models capability the request is disabled and nothing is fetched', async () => {
    const h = harness({ capabilities: ['shell', 'fs'] });
    await h.dispatcher.handle(request(), h.send);
    expect(h.calls).toEqual([]);
    expect(h.sent).toEqual([
      {
        v: 1,
        type: 'result',
        id: 'i1',
        ok: false,
        error: { code: 'capability_disabled', message: expect.any(String) },
      },
    ]);
  });

  const forbidden: Record<string, Record<string, unknown>> = {
    'a path outside the model prefix': { path: '/admin' },
    'a traversal path': { path: '/v1/../secret' },
    'an unsupported method': { method: 'DELETE' },
    'another host': { path: '//evil.example/v1/models' },
  };
  for (const [name, override] of Object.entries(forbidden)) {
    test(`refuses ${name} without contacting anything`, async () => {
      const h = harness({ capabilities: ['models'] });
      await h.dispatcher.handle(request(override), h.send);
      expect(h.calls).toEqual([]);
      expect(h.sent).toEqual([
        { v: 1, type: 'result', id: 'i1', ok: false, error: { code: 'forbidden', message: expect.any(String) } },
      ]);
    });
  }

  test('streams a head chunk, base64 body chunks, then an ok result', async () => {
    const bytes = new Uint8Array([0, 255, 10, 200]);
    const h = harness({
      capabilities: ['models'],
      response: () =>
        new Response(bytes, {
          status: 201,
          headers: { 'content-type': 'application/octet-stream', 'content-length': '4' },
        }),
    });
    await h.dispatcher.handle(request(), h.send);
    expect(h.sent).toEqual([
      {
        v: 1,
        type: 'chunk',
        id: 'i1',
        stream: 'head',
        data: JSON.stringify({ status: 201, headers: { 'content-type': 'application/octet-stream' } }),
      },
      { v: 1, type: 'chunk', id: 'i1', stream: 'body', data: Buffer.from(bytes).toString('base64') },
      { v: 1, type: 'result', id: 'i1', ok: true, value: null },
    ]);
  });

  test('splits large bodies into frames that fit the frame limit', async () => {
    const payload = new Uint8Array(600 * 1024).fill(7);
    const h = harness({ capabilities: ['models'], response: () => new Response(payload) });
    await h.dispatcher.handle(request(), h.send);
    const bodies = h.sent.filter((frame) => frame.stream === 'body');
    expect(bodies.length).toBeGreaterThan(1);
    for (const frame of h.sent) expect(JSON.stringify(frame).length).toBeLessThan(1024 * 1024);
    const joined = Buffer.concat(bodies.map((frame) => Buffer.from(String(frame.data), 'base64')));
    expect(joined.byteLength).toBe(payload.byteLength);
  });

  test('forwards to the local server with the local key and strips caller credentials', async () => {
    const h = harness({ capabilities: ['models'], apiKey: 'local-secret' });
    await h.dispatcher.handle(
      request({ headers: { 'content-type': 'application/json', authorization: 'Bearer cloud', host: 'evil.example' } }),
      h.send,
    );
    expect(h.calls).toHaveLength(1);
    const [call] = h.calls;
    expect(call?.url).toBe('http://127.0.0.1:8000/v1/chat/completions');
    expect(call?.init.method).toBe('POST');
    expect(call?.init.body).toBe('{"model":"qwen"}');
    const headers = call?.init.headers;
    expect(headers instanceof Headers ? Object.fromEntries(headers) : {}).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer local-secret',
    });
  });

  test('does not add an authorization header when no local key is set', async () => {
    const h = harness({ capabilities: ['models'] });
    await h.dispatcher.handle(request({ headers: { authorization: 'Bearer cloud' } }), h.send);
    const headers = h.calls[0]?.init.headers;
    expect(headers instanceof Headers ? headers.has('authorization') : true).toBe(false);
  });

  test('a GET carries no body', async () => {
    const h = harness({ capabilities: ['models'] });
    await h.dispatcher.handle(request({ method: 'GET', path: '/v1/models', body: '' }), h.send);
    expect(h.calls[0]?.init.body).toBeUndefined();
  });

  test('an unreachable local server answers model_unreachable before any chunk', async () => {
    const h = harness({ capabilities: ['models'], fail: true });
    await h.dispatcher.handle(request(), h.send);
    expect(h.sent).toEqual([
      { v: 1, type: 'result', id: 'i1', ok: false, error: { code: 'model_unreachable', message: expect.any(String) } },
    ]);
  });

  test('a cancel aborts the local request', async () => {
    let aborted = false;
    const dispatcher = createDispatcher({
      resolver,
      capabilities: ['models'],
      envAllowlist: [],
      processEnv: {},
      models: [omlx],
      fetcher: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
      log: () => undefined,
    });
    const sent: unknown[] = [];
    const pending = dispatcher.handle(request(), (frame) => sent.push(frame));
    await dispatcher.handle({ v: 1, id: 'c1', type: 'cancel', targetId: 'i1' }, () => undefined);
    await pending;
    expect(aborted).toBe(true);
  });
});
