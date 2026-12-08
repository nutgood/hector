import { afterAll, describe, expect, test } from 'bun:test';
import { fetchPage, type HostResolver, SsrfError, UnsupportedContentError, WebFetchError } from './index';

const ARTICLE_HTML = `<!doctype html>
<html>
<head><title>Slow Cooker Chicken Soup</title></head>
<body>
<nav><a href="/">Home</a><a href="/about">About Zylophone</a><a href="/login">Login Zaphod</a></nav>
<main>
<article>
<h1>Slow Cooker Chicken Soup</h1>
<p>Chicken soup is a comforting dish that has nourished families for generations, and the secret
to a rich broth is simply patience together with a good stock base. This particular method has been
refined over many winter weekends and it never fails to fill the house with a wonderful aroma.</p>
<p>Start by placing two carrots, three celery stalks and a whole onion into the pot. Add the chicken,
cover everything with cold water and bring the pot slowly to a bare simmer. Skim the surface once or
twice and resist the urge to let it boil hard, since a gentle heat keeps the broth clear.</p>
<p>After two hours remove the chicken, shred the meat and return it to the pot together with wide
noodles. Season generously with salt and pepper, simmer for another twenty minutes and serve very hot
with crusty bread. This recipe yields a large pot of soup and it freezes beautifully, which is exactly
why it earns a permanent place in our winter rotation every single year.</p>
</article>
</main>
<footer>Zylophone footer cookie consent banner terms privacy policy</footer>
</body>
</html>`;

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/article') {
      return new Response(ARTICLE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    if (path === '/redirect-private') {
      return new Response(null, { status: 302, headers: { location: 'http://evil.test/stolen' } });
    }
    if (path === '/redirect-article') {
      return new Response(null, { status: 302, headers: { location: '/article' } });
    }
    if (path === '/big') {
      return new Response('x'.repeat(5000), { headers: { 'content-type': 'text/plain' } });
    }
    if (path === '/long') {
      return new Response('y'.repeat(120000), { headers: { 'content-type': 'text/plain' } });
    }
    if (path === '/png') {
      return new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), { headers: { 'content-type': 'image/png' } });
    }
    if (path === '/slow') {
      await Bun.sleep(500);
      return new Response('too late', { headers: { 'content-type': 'text/plain' } });
    }
    return new Response('not found', { status: 404 });
  },
});

afterAll(() => {
  server.stop();
});

const resolver: HostResolver = (host) =>
  Promise.resolve(
    host === 'evil.test' ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '93.184.216.34', family: 4 }],
  );

const localFetch = Object.assign(
  (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input).replace(/^http:\/\/example\.test/, server.url.origin);
    return fetch(url, init);
  },
  { preconnect: fetch.preconnect },
);

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected the promise to reject');
    },
    (error: unknown) => error,
  );
}

describe('fetchPage', () => {
  test('extracts the article title and main text without the nav', async () => {
    const page = await fetchPage('http://example.test/article', { fetchImpl: localFetch, resolver });
    expect(page.url).toBe('http://example.test/article');
    expect(page.contentType).toBe('text/html');
    expect(page.title).toBe('Slow Cooker Chicken Soup');
    expect(page.text).toContain('nourished families for generations');
    expect(page.text).toContain('freezes beautifully');
    expect(page.text).not.toContain('Zylophone');
    expect(page.text).not.toContain('Login Zaphod');
    expect(page.truncated).toBe(false);
  });

  test('follows a redirect hop', async () => {
    const page = await fetchPage('http://example.test/redirect-article', { fetchImpl: localFetch, resolver });
    expect(page.url).toBe('http://example.test/article');
    expect(page.title).toBe('Slow Cooker Chicken Soup');
  });

  test('refuses a redirect to a private address at the hop', async () => {
    const thrown = await rejection(
      fetchPage('http://example.test/redirect-private', { fetchImpl: localFetch, resolver }),
    );
    expect(thrown).toBeInstanceOf(SsrfError);
  });

  test('caps the streamed body at maxBytes and sets truncated', async () => {
    const page = await fetchPage('http://example.test/big', {
      fetchImpl: localFetch,
      resolver,
      maxBytes: 512,
    });
    expect(page.truncated).toBe(true);
    expect(page.text).toBe('x'.repeat(512));
  });

  test('caps text at 100000 characters and sets truncated', async () => {
    const page = await fetchPage('http://example.test/long', { fetchImpl: localFetch, resolver });
    expect(page.truncated).toBe(true);
    expect(page.text).toBe('y'.repeat(100000));
    expect(page.contentType).toBe('text/plain');
  });

  test('refuses an unsupported content type', async () => {
    const thrown = await rejection(fetchPage('http://example.test/png', { fetchImpl: localFetch, resolver }));
    expect(thrown).toBeInstanceOf(UnsupportedContentError);
    if (thrown instanceof UnsupportedContentError) {
      expect(thrown.contentType).toBe('image/png');
    }
  });

  test('times out on a slow response', async () => {
    const thrown = await rejection(
      fetchPage('http://example.test/slow', { fetchImpl: localFetch, resolver, timeoutMs: 50 }),
    );
    expect(thrown).toBeInstanceOf(WebFetchError);
    if (thrown instanceof WebFetchError) {
      expect(thrown.message).toContain('timed out');
    }
  });
});
