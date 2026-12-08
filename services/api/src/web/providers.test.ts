import { describe, expect, test } from 'bun:test';
import { createSearchProvider, WebSearchError } from './providers';
import type { SearchResult, WebSearchConfig } from './types';

interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function stubFetch(captured: CapturedRequest, payload: unknown): typeof fetch {
  const impl = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    captured.url = String(input);
    captured.method = init?.method ?? 'GET';
    captured.headers = Object.fromEntries(new Headers(init?.headers).entries());
    captured.body = init?.body === undefined || init?.body === null ? undefined : String(init.body);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return Object.assign(impl, { preconnect: fetch.preconnect });
}

interface ShapeCase {
  config: WebSearchConfig;
  payload: unknown;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: Record<string, unknown>;
  expected: SearchResult[];
}

const shapeCases: Record<string, ShapeCase> = {
  exa: {
    config: { provider: 'exa', apiKey: 'exa-key' },
    payload: {
      results: [
        {
          title: 'Exa One',
          url: 'https://one.example/x',
          text: '<b>Alpha</b>   beta <i>gamma</i>',
          highlights: ['should be ignored'],
          publishedDate: '2026-01-02T00:00:00Z',
        },
        { title: 'Exa Two', url: 'https://two.example', highlights: ['<em>Highlight</em> one', 'second'] },
        { url: 'https://three.example', text: 'y'.repeat(500) },
      ],
    },
    url: 'https://api.exa.ai/search',
    method: 'POST',
    headers: { 'x-api-key': 'exa-key', 'content-type': 'application/json' },
    body: { query: 'hello world', numResults: 3, contents: { text: { maxCharacters: 500 } } },
    expected: [
      {
        title: 'Exa One',
        url: 'https://one.example/x',
        snippet: 'Alpha beta gamma',
        publishedAt: '2026-01-02T00:00:00Z',
      },
      { title: 'Exa Two', url: 'https://two.example', snippet: 'Highlight one', publishedAt: null },
      { title: '', url: 'https://three.example', snippet: 'y'.repeat(400), publishedAt: null },
    ],
  },
  brave: {
    config: { provider: 'brave', apiKey: 'brave-token' },
    payload: {
      web: {
        results: [
          {
            title: 'Brave One',
            url: 'https://b1.example',
            description: '<p>Brave  snippet</p>',
            page_age: '2026-02-01',
          },
          { title: 'Brave Two', url: 'https://b2.example' },
        ],
      },
    },
    url: 'https://api.search.brave.com/res/v1/web/search?q=hello%20world&count=3',
    method: 'GET',
    headers: { 'x-subscription-token': 'brave-token' },
    expected: [
      { title: 'Brave One', url: 'https://b1.example', snippet: 'Brave snippet', publishedAt: '2026-02-01' },
      { title: 'Brave Two', url: 'https://b2.example', snippet: '', publishedAt: null },
    ],
  },
  'brave-empty-payload': {
    config: { provider: 'brave', apiKey: 'brave-token' },
    payload: {},
    url: 'https://api.search.brave.com/res/v1/web/search?q=hello%20world&count=3',
    method: 'GET',
    headers: { 'x-subscription-token': 'brave-token' },
    expected: [],
  },
  'searxng-trailing-slash-base': {
    config: { provider: 'searxng', baseUrl: 'http://search.local/' },
    payload: {
      results: [
        { title: 'Searx One', url: 'https://s1.example', content: 'plain <br>content', publishedDate: '2026-03-01' },
        { title: 'Searx Two', url: 'https://s2.example' },
      ],
    },
    url: 'http://search.local/search?q=hello%20world&format=json',
    method: 'GET',
    headers: {},
    expected: [
      { title: 'Searx One', url: 'https://s1.example', snippet: 'plain content', publishedAt: '2026-03-01' },
      { title: 'Searx Two', url: 'https://s2.example', snippet: '', publishedAt: null },
    ],
  },
};

describe('createSearchProvider request shape and mapping', () => {
  for (const [name, tc] of Object.entries(shapeCases)) {
    test(name, async () => {
      const captured: CapturedRequest = { url: '', method: '', headers: {}, body: undefined };
      const provider = createSearchProvider(tc.config, stubFetch(captured, tc.payload));
      const results = await provider.search('hello world', { limit: 3 });
      expect(captured.url).toBe(tc.url);
      expect(captured.method).toBe(tc.method);
      for (const [header, value] of Object.entries(tc.headers)) {
        expect(captured.headers[header]).toBe(value);
      }
      if (tc.body !== undefined) {
        expect(JSON.parse(captured.body ?? 'null')).toEqual(tc.body);
      }
      expect(results).toEqual(tc.expected);
    });
  }
});

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected the promise to reject');
    },
    (error: unknown) => error,
  );
}

const errorCases: Record<string, WebSearchConfig> = {
  exa: { provider: 'exa', apiKey: 'k' },
  brave: { provider: 'brave', apiKey: 'k' },
  searxng: { provider: 'searxng', baseUrl: 'http://search.local' },
};

describe('search providers surface status without the body', () => {
  for (const [name, config] of Object.entries(errorCases)) {
    test(name, async () => {
      const failing = Object.assign(async () => new Response('sensitive provider internals', { status: 429 }), {
        preconnect: fetch.preconnect,
      });
      const provider = createSearchProvider(config, failing);
      const thrown = await rejection(provider.search('q', { limit: 1 }));
      expect(thrown).toBeInstanceOf(WebSearchError);
      if (thrown instanceof WebSearchError) {
        expect(thrown.status).toBe(429);
        expect(thrown.message).not.toContain('sensitive');
      }
    });
  }
});
