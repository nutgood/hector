import { expect, test } from 'bun:test';
import {
  checkFetchTarget,
  hostAllowed,
  hostMatches,
  inboundHeaders,
  isSafeHeaderValue,
  isTrustedAuthority,
  outboundHeaders,
  parseAuthority,
} from './egress-policy';

const hostCases: Record<string, { host: string; pattern: string; match: boolean }> = {
  exact: { host: 'caldav.fastmail.com', pattern: 'caldav.fastmail.com', match: true },
  'case and trailing dot': { host: 'CalDAV.Fastmail.com.', pattern: 'caldav.fastmail.com', match: true },
  'different host': { host: 'evil.com', pattern: 'caldav.fastmail.com', match: false },
  'suffix is not exact': { host: 'xcaldav.fastmail.com', pattern: 'caldav.fastmail.com', match: false },
  'subdomain of exact': { host: 'a.caldav.fastmail.com', pattern: 'caldav.fastmail.com', match: false },
  'wildcard one label': { host: 'p01.fastmail.com', pattern: '*.fastmail.com', match: true },
  'wildcard two labels': { host: 'a.b.fastmail.com', pattern: '*.fastmail.com', match: false },
  'wildcard apex': { host: 'fastmail.com', pattern: '*.fastmail.com', match: false },
  'wildcard lookalike': { host: 'evilfastmail.com', pattern: '*.fastmail.com', match: false },
  'wildcard suffix lookalike': { host: 'a.fastmail.com.evil.com', pattern: '*.fastmail.com', match: false },
};

for (const [name, tc] of Object.entries(hostCases)) {
  test(`hostMatches: ${name}`, () => {
    expect(hostMatches(tc.host, tc.pattern)).toBe(tc.match);
  });
}

test('hostAllowed needs one matching pattern', () => {
  expect(hostAllowed('api.example.com', ['other.com', '*.example.com'])).toBe(true);
  expect(hostAllowed('api.example.com', [])).toBe(false);
});

test('outboundHeaders drops hop-by-hop, connection-listed and managed headers and forces identity encoding', () => {
  const headers = outboundHeaders({
    Authorization: 'Basic abc',
    Connection: 'keep-alive, X-Drop-Me',
    'X-Drop-Me': '1',
    'Keep-Alive': 'timeout=5',
    'Proxy-Authorization': 'Bearer hce_x',
    'Transfer-Encoding': 'chunked',
    Upgrade: 'websocket',
    TE: 'trailers',
    Host: 'evil.com',
    'Content-Length': '999',
    'Accept-Encoding': 'gzip',
    Depth: '1',
  });
  expect(headers).toEqual([
    ['Authorization', 'Basic abc'],
    ['Depth', '1'],
    ['accept-encoding', 'identity'],
  ]);
});

test('inboundHeaders keeps repeated headers and drops hop-by-hop and content-length', () => {
  const headers = inboundHeaders([
    'Content-Type',
    'text/plain',
    'Set-Cookie',
    'a=1',
    'Set-Cookie',
    'b=2',
    'Connection',
    'close',
    'Transfer-Encoding',
    'chunked',
    'Content-Length',
    '12',
    'Proxy-Authenticate',
    'Basic',
  ]);
  expect(headers).toEqual([
    ['Content-Type', 'text/plain'],
    ['Set-Cookie', 'a=1'],
    ['Set-Cookie', 'b=2'],
  ]);
});

const headerValueCases: Record<string, { value: string; safe: boolean }> = {
  plain: { value: 'Bearer abc', safe: true },
  cr: { value: 'a\rb', safe: false },
  lf: { value: 'a\nX-Injected: 1', safe: false },
  nul: { value: 'a\0b', safe: false },
};

for (const [name, tc] of Object.entries(headerValueCases)) {
  test(`isSafeHeaderValue: ${name}`, () => {
    expect(isSafeHeaderValue(tc.value)).toBe(tc.safe);
  });
}

const trusted = ['http://127.0.0.1:4100'];

const targetCases: Record<string, { url: string; ok: boolean; trusted?: boolean }> = {
  https: { url: 'https://caldav.fastmail.com/dav/?x=1', ok: true, trusted: false },
  'https explicit 443': { url: 'https://caldav.fastmail.com:443/', ok: true, trusted: false },
  'https other port': { url: 'https://caldav.fastmail.com:8443/', ok: false },
  http: { url: 'http://caldav.fastmail.com/', ok: false },
  'trusted http origin': { url: 'http://127.0.0.1:4100/x', ok: true, trusted: true },
  'trusted host other port': { url: 'http://127.0.0.1:4101/x', ok: false },
  credentials: { url: 'https://user:pw@caldav.fastmail.com/', ok: false },
  'not a url': { url: 'caldav.fastmail.com', ok: false },
  ftp: { url: 'ftp://caldav.fastmail.com/', ok: false },
};

for (const [name, tc] of Object.entries(targetCases)) {
  test(`checkFetchTarget: ${name}`, () => {
    const verdict = checkFetchTarget(tc.url, trusted);
    expect(verdict.ok).toBe(tc.ok);
    if (verdict.ok) expect(verdict.trusted).toBe(tc.trusted ?? false);
  });
}

const authorityCases: Record<string, { value: string; parsed: { host: string; port: number } | null }> = {
  host: { value: 'Api.Example.com:443', parsed: { host: 'api.example.com', port: 443 } },
  ipv6: { value: '[::1]:443', parsed: { host: '::1', port: 443 } },
  'no port': { value: 'api.example.com', parsed: null },
  'port zero': { value: 'api.example.com:0', parsed: null },
  'port too big': { value: 'api.example.com:70000', parsed: null },
  userinfo: { value: 'u@api.example.com:443', parsed: null },
  path: { value: 'api.example.com:443/x', parsed: null },
};

for (const [name, tc] of Object.entries(authorityCases)) {
  test(`parseAuthority: ${name}`, () => {
    expect(parseAuthority(tc.value)).toEqual(tc.parsed);
  });
}

test('isTrustedAuthority matches the host and port of a trusted origin', () => {
  expect(isTrustedAuthority('127.0.0.1:4100', trusted)).toBe(true);
  expect(isTrustedAuthority('127.0.0.1:443', trusted)).toBe(false);
});
