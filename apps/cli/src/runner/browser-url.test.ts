import { describe, expect, test } from 'bun:test';
import { checkBrowserUrl, guardBrowserInput, isRunnerLocalHost, normalizeBrowserUrl } from './browser-url';

describe('normalizeBrowserUrl', () => {
  const cases: Record<string, [string, string]> = {
    'a bare host gets https': ['example.com/a', 'https://example.com/a'],
    'localhost gets http': ['localhost:3000', 'http://localhost:3000'],
    'a loopback ip gets http': ['127.0.0.1:9222/json', 'http://127.0.0.1:9222/json'],
    'an ipv6 loopback gets http': ['[::1]:80', 'http://[::1]:80'],
    'a scheme is kept': ['http://example.com', 'http://example.com'],
    'javascript is kept': ['javascript:alert(1)', 'javascript:alert(1)'],
    'about is kept': ['about:blank', 'about:blank'],
  };
  for (const [name, [raw, expected]] of Object.entries(cases)) {
    test(name, () => expect(normalizeBrowserUrl(raw)).toBe(expected));
  }
});

describe('checkBrowserUrl', () => {
  const allowed: Record<string, [string, string]> = {
    https: ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    http: ['http://example.com', 'http://example.com/'],
    'a bare host': ['example.com', 'https://example.com/'],
    'about:blank': ['about:blank', 'about:blank'],
    'an address of another machine': ['http://203.0.113.9/', 'http://203.0.113.9/'],
  };
  for (const [name, [raw, url]] of Object.entries(allowed)) {
    test(`allows ${name}`, () => expect(checkBrowserUrl(raw)).toEqual({ ok: true, url }));
  }

  const refused = {
    'javascript urls': "javascript:document.body.innerHTML='x'",
    'data urls': 'data:text/html,<p>x</p>',
    'file urls': 'file:///etc/passwd',
    'chrome urls': 'chrome://settings',
    'other about pages': 'about:config',
    localhost: 'http://localhost:9222/json/list',
    'bare localhost': 'localhost:9222',
    'a localhost subdomain': 'http://cdp.localhost/',
    'a trailing-dot localhost': 'http://localhost./',
    'ipv4 loopback': 'http://127.0.0.1:9222/json/list',
    'another loopback address': 'http://127.8.9.10/',
    'a hex loopback': 'http://0x7f.1/',
    'a decimal loopback': 'http://2130706433/',
    'the unspecified ipv4 address': 'http://0.0.0.0:9222/',
    'ipv6 loopback': 'http://[::1]:9222/',
    'the unspecified ipv6 address': 'http://[::]:9222/',
    'ipv4-mapped ipv6 loopback': 'http://[::ffff:127.0.0.1]:9222/',
    'an invalid url': 'http://exa mple.com:99999/',
  };
  for (const [name, raw] of Object.entries(refused)) {
    test(`refuses ${name}`, () => expect(checkBrowserUrl(raw).ok).toBe(false));
  }

  test('a trusted origin bypasses only the runner-address check', () => {
    expect(checkBrowserUrl('http://127.0.0.1:4000/page', ['http://127.0.0.1:4000'])).toEqual({
      ok: true,
      url: 'http://127.0.0.1:4000/page',
    });
    expect(checkBrowserUrl('http://127.0.0.1:4001/', ['http://127.0.0.1:4000']).ok).toBe(false);
  });
});

describe('isRunnerLocalHost', () => {
  const own = new Set(['192.168.1.20', 'fe80::1']);
  const cases: Record<string, [string, boolean]> = {
    'an own ipv4 address': ['192.168.1.20', true],
    'an own ipv6 address': ['[fe80::1]', true],
    'an own address mapped into ipv6': ['[::ffff:c0a8:114]', true],
    'another host on the lan': ['192.168.1.21', false],
    'a public name': ['example.com', false],
  };
  for (const [name, [host, expected]] of Object.entries(cases)) {
    test(name, () => expect(isRunnerLocalHost(host, own)).toBe(expected));
  }
});

describe('guardBrowserInput', () => {
  test('rewrites the navigate url to its normalised form', () => {
    expect(guardBrowserInput('browser_navigate', { url: 'example.com' }, [])).toEqual({
      ok: true,
      value: { url: 'https://example.com/' },
    });
  });

  test('checks the url of a new tab and leaves tab actions without one alone', () => {
    expect(guardBrowserInput('browser_tabs', { action: 'new', url: 'javascript:1' }, [])).toMatchObject({
      ok: false,
      error: { code: 'browser_url_blocked' },
    });
    expect(guardBrowserInput('browser_tabs', { action: 'select', index: 1 }, [])).toEqual({
      ok: true,
      value: { action: 'select', index: 1 },
    });
  });

  test('ignores tools without a url and refuses a url that is not a string', () => {
    expect(guardBrowserInput('browser_click', { url: 'javascript:1' }, [])).toMatchObject({ ok: true });
    expect(guardBrowserInput('browser_navigate', { url: 7 }, [])).toMatchObject({
      ok: false,
      error: { code: 'invalid_request' },
    });
  });
});
