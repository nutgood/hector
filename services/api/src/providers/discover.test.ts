import { afterEach, describe, expect, test } from 'bun:test';
import type { ProbeErrorCode, ProbeResult, ProviderKind } from '@hector/protocol';
import { testDeps } from '../test-helpers';
import { listModels, MAX_DISCOVERED_MODELS, probeChat } from './discover';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Call {
  url: string;
  headers: Record<string, string>;
}

function recordingFetch(response: () => Response | Promise<Response>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: URL | Request | string, init?: RequestInit): Promise<Response> => {
    calls.push({
      url: String(input),
      headers: Object.fromEntries(
        new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).entries(),
      ),
    });
    return response();
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

const openaiCompatible = { kind: 'openai_compatible' as const, baseUrl: 'http://models.test/v1', apiKey: 'sk-test' };
const openaiTarget = { kind: 'openai' as const, baseUrl: null, apiKey: 'sk-openai' };
const anthropicTarget = { kind: 'anthropic' as const, baseUrl: null, apiKey: 'sk-anthropic' };

describe('listModels requests', () => {
  const requestCases: [string, { kind: ProviderKind; baseUrl: string | null; apiKey: string | null }, string][] = [
    ['openai_compatible with a key', openaiCompatible, 'http://models.test/v1/models'],
    ['openai without a key', { ...openaiTarget, apiKey: null }, 'https://api.openai.com/v1/models'],
    ['anthropic', anthropicTarget, 'https://api.anthropic.com/v1/models?limit=1000'],
  ];
  for (const [name, target, url] of requestCases) {
    test(`sends the ${name} request`, async () => {
      const { fetch: fetchImpl, calls } = recordingFetch(() => jsonResponse({ data: [{ id: 'm' }] }));
      const result = await listModels(target, fetchImpl);
      expect(result.ok).toBe(true);
      expect(calls[0]?.url).toBe(url);
    });
  }

  test('uses bearer auth for openai kinds and header auth for anthropic', async () => {
    const compatible = recordingFetch(() => jsonResponse({ data: [] }));
    await listModels(openaiCompatible, compatible.fetch);
    expect(compatible.calls[0]?.headers.authorization).toBe('Bearer sk-test');

    const plain = recordingFetch(() => jsonResponse({ data: [] }));
    await listModels({ ...openaiCompatible, apiKey: null }, plain.fetch);
    expect(plain.calls[0]?.headers.authorization).toBeUndefined();

    const openai = recordingFetch(() => jsonResponse({ data: [] }));
    await listModels(openaiTarget, openai.fetch);
    expect(openai.calls[0]?.headers.authorization).toBe('Bearer sk-openai');

    const anthropic = recordingFetch(() => jsonResponse({ data: [] }));
    await listModels(anthropicTarget, anthropic.fetch);
    expect(anthropic.calls[0]?.headers['x-api-key']).toBe('sk-anthropic');
    expect(anthropic.calls[0]?.headers['anthropic-version']).toBe('2023-06-01');
    expect(anthropic.calls[0]?.headers.authorization).toBeUndefined();
  });

  test('drops a trailing slash from the base url', async () => {
    const { fetch: fetchImpl, calls } = recordingFetch(() => jsonResponse({ data: [] }));
    await listModels({ ...openaiCompatible, baseUrl: 'http://models.test/v1/' }, fetchImpl);
    expect(calls[0]?.url).toBe('http://models.test/v1/models');
  });

  test('throws when openai_compatible has no base url', () => {
    const { fetch: fetchImpl } = recordingFetch(() => jsonResponse({ data: [] }));
    expect(listModels({ kind: 'openai_compatible', baseUrl: null, apiKey: null }, fetchImpl)).rejects.toThrow();
  });
});

describe('listModels responses', () => {
  interface ResponseCase {
    name: string;
    response: Response;
    expected: ProbeResult;
  }
  const responseCases: ResponseCase[] = [
    {
      name: '401 is unauthorized',
      response: jsonResponse({ error: 'nope' }, 401),
      expected: { ok: false, error: 'unauthorized' },
    },
    {
      name: '403 is unauthorized',
      response: jsonResponse('forbidden', 403),
      expected: { ok: false, error: 'unauthorized' },
    },
    {
      name: '500 is bad_response with the status',
      response: jsonResponse('boom', 500),
      expected: { ok: false, error: 'bad_response', status: 500 },
    },
    {
      name: 'a malformed json body is bad_response',
      response: jsonResponse('not json at all', 200),
      expected: { ok: false, error: 'bad_response', status: 200 },
    },
    {
      name: 'a missing data array is bad_response',
      response: jsonResponse({ models: ['a'] }, 200),
      expected: { ok: false, error: 'bad_response', status: 200 },
    },
  ];
  for (const tc of responseCases) {
    test(tc.name, async () => {
      const { fetch: fetchImpl } = recordingFetch(() => tc.response);
      const result = await listModels(openaiTarget, fetchImpl);
      expect(result).toEqual(tc.expected);
    });
  }

  test('the result never carries provider body text', async () => {
    const { fetch: fetchImpl } = recordingFetch(() => jsonResponse('secret internal detail', 500));
    const result = await listModels(openaiTarget, fetchImpl);
    expect(JSON.stringify(result)).not.toContain('secret internal detail');
  });
});

describe('listModels model ids', () => {
  test('drops invalid ids, sorts, dedupes and caps at 500', async () => {
    const many = Array.from({ length: 600 }, (_, index) => ({ id: `model-${String(index).padStart(4, '0')}` }));
    const data = [
      ...many,
      { id: 'b' },
      { id: 'a' },
      { id: 'a' },
      { id: '' },
      { id: 'x'.repeat(201) },
      { id: 42 },
      { name: 'no id' },
      'not an object',
      null,
    ];
    const { fetch: fetchImpl } = recordingFetch(() => jsonResponse({ data }));
    const result = await listModels(openaiTarget, fetchImpl);
    if (!result.ok) {
      throw new Error(`expected success, got ${JSON.stringify(result)}`);
    }
    expect(result.models.length).toBe(MAX_DISCOVERED_MODELS);
    expect(result.models.slice(0, 2)).toEqual(['a', 'b']);
    expect(result.models).toEqual([...result.models].sort());
    expect(new Set(result.models).size).toBe(result.models.length);
    expect(result.models).not.toContain('');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  test('a provider with no models returns an empty list', async () => {
    const { fetch: fetchImpl } = recordingFetch(() => jsonResponse({ data: [] }));
    expect(await listModels(openaiTarget, fetchImpl)).toMatchObject({ ok: true, models: [] });
  });
});

describe('listModels transport failures', () => {
  test('a rejected fetch is unreachable', async () => {
    const { fetch: fetchImpl } = recordingFetch(() => Promise.reject(new TypeError('fetch failed')));
    expect(await listModels(openaiTarget, fetchImpl)).toEqual({ ok: false, error: 'unreachable' });
  });

  test('an aborted request is a timeout', async () => {
    const hangingFetch = ((_input: URL | Request | string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
        });
      })) as typeof fetch;
    expect(await listModels(openaiTarget, hangingFetch, { timeoutMs: 25 })).toEqual({
      ok: false,
      error: 'timeout',
    });
  });

  test('a body read that aborts is a timeout', async () => {
    const fetchImpl = ((_input: URL | Request | string, init?: RequestInit) =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              init?.signal?.addEventListener(
                'abort',
                () => controller.error(Object.assign(new Error('timed out'), { name: 'TimeoutError' })),
                { once: true },
              );
            },
          }),
          { status: 200 },
        ),
      )) as typeof fetch;
    expect(await listModels(openaiTarget, fetchImpl, { timeoutMs: 25 })).toEqual({
      ok: false,
      error: 'timeout',
    });
  });
});

function chatResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const completion = {
  id: 'chatcmpl-1',
  object: 'chat.completion',
  created: 1796673600,
  model: 'm1',
  choices: [{ index: 0, message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

describe('probeChat', () => {
  const ctx = testDeps();

  interface ChatCase {
    name: string;
    response: () => Response;
    expectedOk: boolean;
    expectedError?: ProbeErrorCode;
    expectedStatus?: number;
  }
  const chatCases: ChatCase[] = [
    { name: 'a completion succeeds', response: () => chatResponse(completion), expectedOk: true },
    {
      name: 'a 401 is unauthorized',
      response: () => chatResponse({ error: 'bad key' }, 401),
      expectedOk: false,
      expectedError: 'unauthorized',
    },
    {
      name: 'a 403 is unauthorized',
      response: () => chatResponse({ error: 'no' }, 403),
      expectedOk: false,
      expectedError: 'unauthorized',
    },
    {
      name: 'a 500 is bad_response with the status',
      response: () => chatResponse('boom', 500),
      expectedOk: false,
      expectedError: 'bad_response',
      expectedStatus: 500,
    },
  ];
  for (const tc of chatCases) {
    test(tc.name, async () => {
      globalThis.fetch = (async (_input: URL | Request | string, _init?: RequestInit): Promise<Response> =>
        tc.response()) as typeof fetch;
      const result = await probeChat(ctx.deps, openaiCompatible, null, 'm1');
      expect(result.ok).toBe(tc.expectedOk);
      if (!tc.expectedOk) {
        if (result.ok) {
          throw new Error('expected a failed probe');
        }
        if (tc.expectedError === undefined) {
          throw new Error('case is missing the expected error code');
        }
        expect(result.error).toBe(tc.expectedError);
        if (tc.expectedStatus !== undefined) {
          expect('status' in result ? result.status : undefined).toBe(tc.expectedStatus);
        }
      } else if (!result.ok) {
        throw new Error(`expected success, got ${JSON.stringify(result)}`);
      } else {
        expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      }
    });
  }

  test('a rejected fetch is unreachable', async () => {
    globalThis.fetch = (async (_input: URL | Request | string, _init?: RequestInit): Promise<Response> => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await probeChat(ctx.deps, openaiCompatible, null, 'm1')).toEqual({ ok: false, error: 'unreachable' });
  });

  test('a hanging request is a timeout', async () => {
    globalThis.fetch = ((_input: URL | Request | string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
        });
      })) as typeof fetch;
    expect(await probeChat(ctx.deps, openaiCompatible, null, 'm1', { timeoutMs: 25 })).toEqual({
      ok: false,
      error: 'timeout',
    });
  });
});
