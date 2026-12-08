import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { testApp, testDeps } from '../test-helpers';
import type { AppEnv } from './env';
import { API_CSP, HTML_CSP } from './security-headers';

const INDEX_BODY = '<!doctype html><html><head><title>Hector</title></head><body><div id="root"></div></body></html>';

const parent = mkdtempSync(join(tmpdir(), 'hector-web-test-'));
const webRoot = join(parent, 'web');
mkdirSync(webRoot);
mkdirSync(join(webRoot, '_expo'));
mkdirSync(join(webRoot, 'assets'));
writeFileSync(join(webRoot, 'index.html'), INDEX_BODY);
writeFileSync(join(webRoot, 'favicon.ico'), 'icon');
writeFileSync(join(webRoot, 'sw.js'), "self.addEventListener('push', () => {});");
writeFileSync(join(webRoot, '_expo', 'app.js'), 'console.log(1);');
writeFileSync(join(webRoot, 'assets', 'index-C3x9a1.js'), 'console.log(2);');
writeFileSync(join(webRoot, 'assets', 'inter-latin-wght-normal-Dx4kXJAl.woff2'), 'font');
writeFileSync(join(parent, 'secret.txt'), 'secret-data');

function webApp(dir: string = webRoot): Hono<AppEnv> {
  return testApp(testDeps({ env: { HECTOR_WEB_DIR: dir } }));
}

async function errorCodeOf(res: Response): Promise<string> {
  const body = (await res.json()) as { error?: { code?: string } };
  return body.error?.code ?? '';
}

test('GET / serves index.html with the html CSP and no-cache', async () => {
  const res = await webApp().request('/');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type') ?? '').toContain('text/html');
  expect(res.headers.get('cache-control')).toBe('no-cache');
  expect(res.headers.get('content-security-policy')).toBe(HTML_CSP);
  expect(await res.text()).toBe(INDEX_BODY);
});

test('HEAD / returns the same headers and no body', async () => {
  const res = await webApp().request('/', { method: 'HEAD' });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type') ?? '').toContain('text/html');
  expect(res.headers.get('cache-control')).toBe('no-cache');
  expect(res.headers.get('content-security-policy')).toBe(HTML_CSP);
  expect(await res.text()).toBe('');
});

test('GET /index.html gets no-cache too', async () => {
  const res = await webApp().request('/index.html');
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-cache');
  expect(res.headers.get('content-security-policy')).toBe(HTML_CSP);
});

for (const name of ['a deep link', 'a nested unknown path', 'a path ending in a slash']) {
  test(`the SPA fallback serves index.html for ${name}`, async () => {
    const path =
      name === 'a deep link' ? '/threads/42' : name === 'a nested unknown path' ? '/native-signin' : '/settings/';
    const res = await webApp().request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type') ?? '').toContain('text/html');
    expect(res.headers.get('content-security-policy')).toBe(HTML_CSP);
    expect(await res.text()).toBe(INDEX_BODY);
  });
}

test('assets under /_expo/ are cached immutably with the api CSP', async () => {
  const app = webApp();
  const res = await app.request('/_expo/app.js');
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect(res.headers.get('content-security-policy')).toBe(API_CSP);
  expect(await res.text()).toBe('console.log(1);');

  const head = await app.request('/_expo/app.js', { method: 'HEAD' });
  expect(head.status).toBe(200);
  expect(head.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect(await head.text()).toBe('');
});

const viteAssets: Record<string, string> = {
  '/assets/index-C3x9a1.js': 'console.log(2);',
  '/assets/inter-latin-wght-normal-Dx4kXJAl.woff2': 'font',
};

for (const [path, body] of Object.entries(viteAssets)) {
  test(`vite's hashed asset ${path} is cached immutably with the api CSP`, async () => {
    const res = await webApp().request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('content-security-policy')).toBe(API_CSP);
    expect(await res.text()).toBe(body);
  });
}

test('a missing vite asset 404s instead of falling back to index.html', async () => {
  const res = await webApp().request('/assets/index-gone.js');
  expect(res.status).toBe(404);
});

test('the html CSP lets a vite build load its own scripts, styles and fonts but no inline script', () => {
  const directives = new Map(
    HTML_CSP.split(';').map((part) => {
      const [name = '', ...values] = part.trim().split(/\s+/);
      return [name, values] as const;
    }),
  );
  expect(directives.get('default-src')).toEqual(["'self'"]);
  expect(directives.has('script-src')).toBe(false);
  expect(directives.has('font-src')).toBe(false);
  expect(directives.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
  expect(directives.get('connect-src')).toEqual(["'self'"]);
});

test('the service worker is scoped to the root and revalidated on every load', async () => {
  const res = await webApp().request('/sw.js');
  expect(res.status).toBe(200);
  expect(res.headers.get('service-worker-allowed')).toBe('/');
  expect(res.headers.get('cache-control')).toBe('no-cache');
  expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  expect(res.headers.get('content-security-policy')).toBe(API_CSP);
  expect(await res.text()).toBe("self.addEventListener('push', () => {});");
});

test('other static files keep their defaults', async () => {
  const res = await webApp().request('/favicon.ico');
  expect(res.status).toBe(200);
  expect(res.headers.get('service-worker-allowed')).toBeNull();
  expect(res.headers.get('cache-control')).toBeNull();
});

test('unknown paths with an extension return 404', async () => {
  const res = await webApp().request('/missing.js');
  expect(res.status).toBe(404);
  expect(await errorCodeOf(res)).toBe('not_found');
  expect(res.headers.get('content-security-policy')).toBe(API_CSP);
});

for (const path of ['/%2e%2e/secret.txt', '/%2e%2e%2f%2e%2e/etc/passwd', '/_expo/%2e%2e/secret.txt']) {
  test(`path traversal through ${path} is refused`, async () => {
    const res = await webApp().request(`https://hector.test${path}`);
    expect(res.status).toBe(404);
    expect(await errorCodeOf(res)).toBe('not_found');
    expect(res.headers.get('content-security-policy')).toBe(API_CSP);
  });
}

test('encoded null bytes and invalid escapes are refused', async () => {
  const app = webApp();
  for (const path of ['/%69ndex.html%00', '/%zz']) {
    const res = await app.request(`https://hector.test${path}`);
    expect(res.status).toBe(404);
    expect(await errorCodeOf(res)).toBe('not_found');
  }
});

test('api routes and health probes keep serving and keep the api CSP', async () => {
  const app = webApp();
  const health = await app.request('/healthz');
  expect(health.status).toBe(200);
  expect(await health.text()).toBe('{"ok":true}');
  expect(health.headers.get('content-security-policy')).toBe(API_CSP);

  const me = await app.request('/api/v1/me');
  expect(me.status).toBe(401);
  expect(me.headers.get('content-security-policy')).toBe(API_CSP);

  const unknownApi = await app.request('/api/v1/unknown');
  expect(unknownApi.status).toBe(404);
  expect(await errorCodeOf(unknownApi)).toBe('not_found');
  expect(unknownApi.headers.get('content-security-policy')).toBe(API_CSP);
});

test('a missing index.html means the SPA fallback 404s too', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'hector-web-empty-'));
  const res = await webApp(empty).request('/threads/1');
  expect(res.status).toBe(404);
  expect(await errorCodeOf(res)).toBe('not_found');
});

test('without HECTOR_WEB_DIR non-api paths still 404', async () => {
  const res = await testApp(testDeps()).request('/threads/42');
  expect(res.status).toBe(404);
  expect(await errorCodeOf(res)).toBe('not_found');
});
