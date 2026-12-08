import type { InferHead, RunnerRequest } from '@hector/protocol';
import { failure, type Outcome, success } from './outcome';

export type ModelEndpoint = { id: string; baseUrl: string };
export type InferRequest = Extract<RunnerRequest, { type: 'infer' }>;
export type Fetcher = (url: URL, init: RequestInit) => Promise<Response>;

export interface InferContext {
  models: ModelEndpoint[];
  apiKey: string | undefined;
  fetcher: Fetcher;
  signal: AbortSignal;
  sendChunk(stream: 'head' | 'body', data: string): void;
}

const ALLOWED_METHODS = new Set(['GET', 'POST']);
const DROPPED_REQUEST_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'accept-encoding',
  'authorization',
  'proxy-authorization',
  'cookie',
]);
const DROPPED_RESPONSE_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection']);
const BODY_CHUNK_BYTES = 192 * 1024;

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function underPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function inferTarget(models: ModelEndpoint[], method: string, path: string): URL | null {
  if (!ALLOWED_METHODS.has(method.toUpperCase()) || !path.startsWith('/')) return null;
  for (const model of models) {
    const base = parseUrl(model.baseUrl);
    if (base === null) continue;
    const target = parseUrl(`${base.origin}${path}`);
    if (target === null || target.origin !== base.origin || target.username !== '' || target.password !== '') continue;
    if (underPrefix(target.pathname, base.pathname.replace(/\/+$/, ''))) return target;
  }
  return null;
}

function forwardedHeaders(headers: Record<string, string>, apiKey: string | undefined): Headers {
  const forwarded = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (!DROPPED_REQUEST_HEADERS.has(name.toLowerCase())) forwarded.set(name, value);
  }
  if (apiKey !== undefined) forwarded.set('authorization', `Bearer ${apiKey}`);
  return forwarded;
}

function responseHead(response: Response): InferHead {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    if (!DROPPED_RESPONSE_HEADERS.has(name.toLowerCase())) headers[name] = value;
  });
  return { status: response.status, headers };
}

export async function runInfer(request: InferRequest, ctx: InferContext): Promise<Outcome> {
  const target = inferTarget(ctx.models, request.method, request.path);
  if (target === null) return failure('forbidden', 'Inference request is not allowed');
  const method = request.method.toUpperCase();
  let response: Response;
  try {
    response = await ctx.fetcher(target, {
      method,
      headers: forwardedHeaders(request.headers, ctx.apiKey),
      body: method === 'GET' ? undefined : request.body,
      redirect: 'manual',
      signal: ctx.signal,
    });
  } catch {
    return failure('model_unreachable', 'Local model server is unreachable');
  }
  ctx.sendChunk('head', JSON.stringify(responseHead(response)));
  if (response.body === null) return success(null);
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (let offset = 0; offset < value.byteLength; offset += BODY_CHUNK_BYTES) {
        ctx.sendChunk('body', Buffer.from(value.subarray(offset, offset + BODY_CHUNK_BYTES)).toString('base64'));
      }
    }
  } catch {
    return failure('model_stream_failed', 'Local model server stream failed');
  }
  return success(null);
}
