export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
}

export interface SearchProvider {
  search(query: string, opts: { limit: number; signal?: AbortSignal }): Promise<SearchResult[]>;
}

export type WebSearchConfig =
  | { provider: 'exa'; apiKey: string }
  | { provider: 'brave'; apiKey: string }
  | { provider: 'searxng'; baseUrl: string };
