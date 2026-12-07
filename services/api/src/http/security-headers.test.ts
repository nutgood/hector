import { describe, expect, test } from 'bun:test';
import { testApp, testDeps } from '../test-helpers';

function appWithRoutes(ctx: ReturnType<typeof testDeps>) {
  const app = testApp(ctx);
  app.get('/boom', () => {
    throw new Error('boom');
  });
  return app;
}

const basics = [
  'X-Content-Type-Options',
  'Referrer-Policy',
  'X-Frame-Options',
  'Content-Security-Policy',
  'Cross-Origin-Resource-Policy',
];

describe('securityHeaders', () => {
  for (const [name, path, status] of [
    ['present on 200', '/healthz', 200],
    ['present on 404', '/nope', 404],
    ['present on 500', '/boom', 500],
  ] as const) {
    test(name, async () => {
      const ctx = testDeps();
      const app = appWithRoutes(ctx);
      const res = await app.request(path);
      expect(res.status).toBe(status);
      for (const header of basics) {
        expect(res.headers.get(header)).not.toBeNull();
      }
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; frame-ancestors 'none'");
      expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    });
  }

  test('HSTS present for https config', async () => {
    const ctx = testDeps();
    const app = appWithRoutes(ctx);
    const res = await app.request('/healthz');
    expect(res.headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
  });

  test('HSTS absent for http config', async () => {
    const ctx = testDeps({ env: { HECTOR_PUBLIC_URL: 'http://localhost:8080' } });
    const app = appWithRoutes(ctx);
    const res = await app.request('/healthz');
    expect(res.headers.get('Strict-Transport-Security')).toBeNull();
  });

  const cacheCases: [string, string, string | null][] = [
    ['/healthz has no cache-control', '/healthz', null],
    ['/api/* is no-store', '/api/v1/anything', 'no-store'],
    ['non-api path has no cache-control', '/other', null],
  ];

  for (const [name, path, expected] of cacheCases) {
    test(name, async () => {
      const ctx = testDeps();
      const app = appWithRoutes(ctx);
      const res = await app.request(path);
      expect(res.headers.get('Cache-Control')).toBe(expected);
    });
  }
});
