import { z } from 'zod';
import type { SearchProvider, WebSearchConfig } from './types';

export class WebSearchError extends Error {
  readonly status: number;

  constructor(provider: string, status: number) {
    super(`${provider} search failed with status ${status}`);
    this.name = 'WebSearchError';
    this.status = status;
  }
}

const EXA_BASE_URL = 'https://api.exa.ai';
const BRAVE_BASE_URL = 'https://api.search.brave.com';
const SNIPPET_MAX_CHARS = 400;

const optionalText = z.string().nullish();

const exaResponseSchema = z.object({
  results: z
    .array(
      z.object({
        title: optionalText,
        url: z.string(),
        text: optionalText,
        highlights: z.array(z.string()).nullish(),
        publishedDate: optionalText,
      }),
    )
    .default([]),
});

const braveResponseSchema = z.object({
  web: z
    .object({
      results: z
        .array(
          z.object({
            title: optionalText,
            url: z.string(),
            description: optionalText,
            page_age: optionalText,
          }),
        )
        .default([]),
    })
    .default({ results: [] }),
});

const searxngResponseSchema = z.object({
  results: z
    .array(
      z.object({
        title: optionalText,
        url: z.string(),
        content: optionalText,
        publishedDate: optionalText,
      }),
    )
    .default([]),
});

function cleanSnippet(value: string | null | undefined): string {
  const text = (value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > SNIPPET_MAX_CHARS ? text.slice(0, SNIPPET_MAX_CHARS) : text;
}

async function fetchJson(url: string, init: RequestInit, fetchImpl: typeof fetch, provider: string): Promise<unknown> {
  const response = await fetchImpl(url, init);
  if (!response.ok) {
    throw new WebSearchError(provider, response.status);
  }
  return await response.json();
}

function exaProvider(apiKey: string, fetchImpl: typeof fetch): SearchProvider {
  return {
    async search(query, { limit, signal }) {
      const payload = exaResponseSchema.parse(
        await fetchJson(
          `${EXA_BASE_URL}/search`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
            body: JSON.stringify({ query, numResults: limit, contents: { text: { maxCharacters: 500 } } }),
            signal,
          },
          fetchImpl,
          'exa',
        ),
      );
      return payload.results.map((result) => ({
        title: result.title ?? '',
        url: result.url,
        snippet: cleanSnippet(result.text ?? result.highlights?.[0]),
        publishedAt: result.publishedDate ?? null,
      }));
    },
  };
}

function braveProvider(apiKey: string, fetchImpl: typeof fetch): SearchProvider {
  return {
    async search(query, { limit, signal }) {
      const payload = braveResponseSchema.parse(
        await fetchJson(
          `${BRAVE_BASE_URL}/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`,
          { headers: { accept: 'application/json', 'X-Subscription-Token': apiKey }, signal },
          fetchImpl,
          'brave',
        ),
      );
      return payload.web.results.map((result) => ({
        title: result.title ?? '',
        url: result.url,
        snippet: cleanSnippet(result.description),
        publishedAt: result.page_age ?? null,
      }));
    },
  };
}

function searxngProvider(baseUrl: string, fetchImpl: typeof fetch): SearchProvider {
  return {
    async search(query, { signal }) {
      const payload = searxngResponseSchema.parse(
        await fetchJson(
          `${baseUrl.replace(/\/+$/, '')}/search?q=${encodeURIComponent(query)}&format=json`,
          { headers: { accept: 'application/json' }, signal },
          fetchImpl,
          'searxng',
        ),
      );
      return payload.results.map((result) => ({
        title: result.title ?? '',
        url: result.url,
        snippet: cleanSnippet(result.content),
        publishedAt: result.publishedDate ?? null,
      }));
    },
  };
}

export function createSearchProvider(config: WebSearchConfig, fetchImpl: typeof fetch = fetch): SearchProvider {
  if (config.provider === 'exa') return exaProvider(config.apiKey, fetchImpl);
  if (config.provider === 'brave') return braveProvider(config.apiKey, fetchImpl);
  return searxngProvider(config.baseUrl, fetchImpl);
}
