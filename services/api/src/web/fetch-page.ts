import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { assertPublicUrl, type HostResolver } from './ssrf';

export class WebFetchError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'WebFetchError';
    this.status = status;
  }
}

export class UnsupportedContentError extends Error {
  readonly contentType: string;

  constructor(contentType: string) {
    super(`content type ${contentType} is not supported`);
    this.name = 'UnsupportedContentError';
    this.contentType = contentType;
  }
}

export interface FetchPageOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  resolver?: HostResolver;
  maxBytes?: number;
  timeoutMs?: number;
}

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
  contentType: string;
  truncated: boolean;
}

const MAX_BYTES = 2 * 1024 * 1024;
const TEXT_MAX_CHARS = 100_000;
const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 15_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const PLAIN_TYPES = new Set(['text/plain', 'application/json', 'text/markdown']);

function extractHtml(html: string): { title: string; text: string } {
  const { document } = parseHTML(html);
  const parsed = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0]).parse();
  if (parsed?.textContent) {
    return { title: parsed.title ?? document.title, text: parsed.textContent };
  }
  return { title: document.title, text: document.body?.textContent ?? '' };
}

function mediaType(header: string | null): string {
  return (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export async function readCappedBody(
  response: Response,
  maxBytes: number,
): Promise<{ body: string; truncated: boolean }> {
  if (response.body === null) {
    return { body: '', truncated: false };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    const remaining = maxBytes - loaded;
    if (value.length > remaining) {
      const part = value.slice(0, Math.max(remaining, 0));
      chunks.push(part);
      loaded += part.length;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    loaded += value.length;
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { body: new TextDecoder().decode(merged), truncated };
}

async function fetchFinalResponse(
  url: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  resolver: HostResolver | undefined,
): Promise<{ response: Response; current: URL }> {
  let current = await assertPublicUrl(url, resolver);
  for (let hop = 0; ; hop += 1) {
    const response = await fetchImpl(current.toString(), {
      redirect: 'manual',
      signal,
      headers: { accept: 'text/html, text/plain, application/json, text/markdown' },
    });
    if (!REDIRECT_STATUSES.has(response.status)) {
      return { response, current };
    }
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (location === null) {
      return { response, current };
    }
    if (hop >= MAX_REDIRECTS) {
      throw new WebFetchError('too many redirects');
    }
    current = await assertPublicUrl(new URL(location, current).toString(), resolver);
  }
}

export async function fetchPage(url: string, options: FetchPageOptions = {}): Promise<FetchedPage> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const upstream = options.signal;
  const controller = new AbortController();
  let timedOut = false;
  const onUpstreamAbort = () => controller.abort(upstream?.reason);
  if (upstream?.aborted) {
    controller.abort(upstream.reason);
  } else {
    upstream?.addEventListener('abort', onUpstreamAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const { response, current } = await fetchFinalResponse(url, fetchImpl, controller.signal, options.resolver);
    if (!response.ok) {
      await response.body?.cancel();
      throw new WebFetchError(`fetch failed with status ${response.status}`, response.status);
    }
    const contentType = mediaType(response.headers.get('content-type'));
    const { body, truncated } = await readCappedBody(response, maxBytes);
    let title = '';
    let text = body;
    if (contentType === 'text/html') {
      const extracted = extractHtml(body);
      title = extracted.title;
      text = extracted.text;
    } else if (!PLAIN_TYPES.has(contentType)) {
      throw new UnsupportedContentError(contentType);
    }
    const collapsed = collapseWhitespace(text);
    const capped = collapsed.length > TEXT_MAX_CHARS;
    return {
      url: current.toString(),
      title,
      text: capped ? collapsed.slice(0, TEXT_MAX_CHARS) : collapsed,
      contentType,
      truncated: truncated || capped,
    };
  } catch (error) {
    if (timedOut) {
      throw new WebFetchError(`fetch timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener('abort', onUpstreamAbort);
  }
}
