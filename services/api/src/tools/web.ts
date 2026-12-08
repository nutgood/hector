import type { ToolResult } from '@hector/agent-core';
import { z } from 'zod';
import type { Deps } from '../deps';
import {
  createSearchProvider,
  fetchPage,
  SsrfError,
  UnsupportedContentError,
  WebFetchError,
  type WebSearchConfig,
} from '../web';
import { type ToolDefinition, toolError } from './registry';

export const SEARCH_RESULT_LIMIT = 8;
export const FETCH_TEXT_MAX_CHARS = 20_000;

const searchInput = z.object({ query: z.string().trim().min(1).max(500) });
const fetchInput = z.object({ url: z.string().min(1).max(4096) });

function fetchFailure(error: unknown): ToolResult {
  if (error instanceof SsrfError) return toolError('url_not_allowed');
  if (error instanceof UnsupportedContentError) return toolError('unsupported_content');
  if (error instanceof WebFetchError) return toolError('fetch_failed');
  throw error;
}

function searchTool(deps: Deps, config: WebSearchConfig): ToolDefinition {
  const provider = createSearchProvider(config, deps.web?.fetch);
  return {
    spec: {
      name: 'web_search',
      description: 'Search the web. Returns titles, urls and snippets.',
      inputSchema: searchInput,
    },
    tier: 1,
    taints: true,
    async execute(ctx, input) {
      const { query } = searchInput.parse(input);
      try {
        const results = await provider.search(query, { limit: SEARCH_RESULT_LIMIT, signal: ctx.signal });
        return { output: { results: results.slice(0, SEARCH_RESULT_LIMIT) }, isError: false };
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        return toolError('search_failed');
      }
    },
  };
}

function fetchTool(deps: Deps): ToolDefinition {
  return {
    spec: {
      name: 'web_fetch',
      description: 'Fetch a public web page and return its readable text.',
      inputSchema: fetchInput,
    },
    tier: 1,
    taints: true,
    async execute(ctx, input) {
      const { url } = fetchInput.parse(input);
      try {
        const page = await fetchPage(url, {
          signal: ctx.signal,
          fetchImpl: deps.web?.fetch,
          resolver: deps.web?.resolver,
        });
        const capped = page.text.length > FETCH_TEXT_MAX_CHARS;
        return {
          output: {
            url: page.url,
            title: page.title,
            text: capped ? page.text.slice(0, FETCH_TEXT_MAX_CHARS) : page.text,
            truncated: page.truncated || capped,
          },
          isError: false,
        };
      } catch (error) {
        return fetchFailure(error);
      }
    },
  };
}

export function webTools(deps: Deps, search: WebSearchConfig | null): ToolDefinition[] {
  return search === null ? [fetchTool(deps)] : [searchTool(deps, search), fetchTool(deps)];
}
