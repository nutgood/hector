import { extname, join, resolve, sep } from 'node:path';
import { type Config, HttpError } from '@hector/core';
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { AppEnv } from './env';

const NO_CACHE = 'no-cache';
const SERVICE_WORKER_PATH = '/sw.js';
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
const HASHED_ASSET_PREFIXES = ['/_expo/', '/assets/'];

function notFound(): HttpError {
  return new HttpError(404, 'not_found', 'Not found');
}

function decodeRequestPath(path: string): string | null {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

function insideRoot(root: string, target: string): boolean {
  return target === root || target.startsWith(root + sep);
}

function serveFile(
  file: ReturnType<typeof Bun.file>,
  cacheControl: string | undefined,
  extra: Record<string, string> = {},
): Response {
  const headers: Record<string, string> = {
    'content-type': file.type === '' ? 'application/octet-stream' : file.type,
    ...extra,
  };
  if (cacheControl !== undefined) {
    headers['cache-control'] = cacheControl;
  }
  return new Response(file, { headers });
}

function serveServiceWorker(file: ReturnType<typeof Bun.file>): Response {
  return serveFile(file, NO_CACHE, {
    'content-type': 'text/javascript; charset=utf-8',
    'service-worker-allowed': '/',
  });
}

function isApiPath(path: string): boolean {
  return path.startsWith('/api/') || path === '/healthz' || path === '/readyz';
}

async function serveWeb(c: Context<AppEnv>, root: string, index: string): Promise<Response> {
  if (isApiPath(c.req.path)) {
    throw notFound();
  }
  const decoded = decodeRequestPath(c.req.path);
  if (decoded === null || decoded.includes('\u0000')) {
    throw notFound();
  }
  const target = resolve(join(root, decoded));
  if (!insideRoot(root, target)) {
    throw notFound();
  }
  const requested = target === root ? index : target;
  const file = Bun.file(requested);
  if (await file.exists()) {
    if (decoded === SERVICE_WORKER_PATH) {
      return serveServiceWorker(file);
    }
    const cache =
      requested === index
        ? NO_CACHE
        : HASHED_ASSET_PREFIXES.some((prefix) => c.req.path.startsWith(prefix))
          ? IMMUTABLE_CACHE
          : undefined;
    return serveFile(file, cache);
  }
  if (extname(decoded) !== '') {
    throw notFound();
  }
  const fallback = Bun.file(index);
  if (await fallback.exists()) {
    return serveFile(fallback, NO_CACHE);
  }
  throw notFound();
}

export function webRoutes(config: Config): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  if (config.webDir === undefined) {
    return routes;
  }
  const root = resolve(config.webDir);
  const index = resolve(join(root, 'index.html'));
  routes.get('/*', (c) => serveWeb(c, root, index));
  return routes;
}
