import { describe, expect, test } from 'bun:test';
import { testApp, testDeps } from '../test-helpers';

function csrfApp() {
  const ctx = testDeps();
  const app = testApp(ctx);
  app.post('/api/echo', (c) => c.json({ ok: true }));
  app.get('/api/get', (c) => c.json({ ok: true }));
  app.post('/hook', (c) => c.json({ ok: true }));
  return app;
}

interface CsrfCase {
  method: string;
  path: string;
  headers: Record<string, string>;
  status: number;
  code?: string;
}

const origin = 'https://hector.test';
const bearer = { Authorization: 'Bearer some-token' };
const sessionCookie = { Cookie: 'theme=dark; __Host-hector_at=abc' };

describe('csrf', () => {
  const cases: Record<string, CsrfCase> = {
    'GET with session cookie passes': {
      method: 'GET',
      path: '/api/get',
      headers: sessionCookie,
      status: 200,
    },
    'bearer passes without origin': { method: 'POST', path: '/api/echo', headers: bearer, status: 200 },
    'matching origin passes': {
      method: 'POST',
      path: '/api/echo',
      headers: { Origin: origin },
      status: 200,
    },
    'mismatched origin is 403': {
      method: 'POST',
      path: '/api/echo',
      headers: { Origin: 'https://evil.test' },
      status: 403,
      code: 'csrf_failed',
    },
    'no origin with __Host session cookie is 403': {
      method: 'POST',
      path: '/api/echo',
      headers: { Cookie: '__Host-hector_at=abc' },
      status: 403,
      code: 'csrf_failed',
    },
    'no origin with refresh cookie is 403': {
      method: 'POST',
      path: '/api/echo',
      headers: { Cookie: 'a=1; hector_rt=abc' },
      status: 403,
      code: 'csrf_failed',
    },
    'cookie name that only contains a session name passes': {
      method: 'POST',
      path: '/api/echo',
      headers: { Cookie: 'xhector_at=abc; __Host-hector_x=1' },
      status: 200,
    },
    'no origin and no cookie reaches routing 404': {
      method: 'POST',
      path: '/api/unknown',
      headers: {},
      status: 404,
    },
    'non-api path is not checked': {
      method: 'POST',
      path: '/hook',
      headers: sessionCookie,
      status: 200,
    },
  };

  for (const [name, tc] of Object.entries(cases)) {
    test(name, async () => {
      const app = csrfApp();
      const res = await app.request(tc.path, { method: tc.method, headers: tc.headers });
      expect(res.status).toBe(tc.status);
      if (tc.code !== undefined) {
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code).toBe(tc.code);
      }
    });
  }
});
