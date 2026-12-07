import { describe, expect, test } from 'bun:test';
import type { Cidr } from '@hector/core';
import { parseCidr } from '@hector/core';
import { testApp, testDeps } from '../test-helpers';
import { rateLimitKey, resolveClientIp } from './client-ip';

const trusted: Cidr[] = [parseCidr('10.0.0.0/8'), parseCidr('2001:db8::/32')].flatMap((cidr) =>
  cidr === null ? [] : [cidr],
);

describe('resolveClientIp', () => {
  const cases: [string, string, string | undefined, string][] = [
    ['untrusted peer ignores XFF', '8.8.8.8', '203.0.113.5, 10.0.0.2', '8.8.8.8'],
    ['trusted peer, rightmost untrusted hop wins', '10.0.0.1', '203.0.113.5, 10.0.0.2', '203.0.113.5'],
    ['spoofed leftmost entries are ignored', '10.0.0.1', '233.233.233.233, 203.0.113.5', '203.0.113.5'],
    ['all trusted returns leftmost', '10.0.0.1', '10.1.1.1, 10.2.2.2', '10.1.1.1'],
    ['empty header returns peer', '10.0.0.1', '', '10.0.0.1'],
    ['absent header returns peer', '10.0.0.1', undefined, '10.0.0.1'],
    ['invalid entry stops the walk', '10.0.0.1', '203.0.113.5, bogus, 10.0.0.2', '10.0.0.2'],
    ['invalid rightmost entry falls back to peer', '10.0.0.1', '203.0.113.5, bogus', '10.0.0.1'],
    ['ipv6 untrusted peer ignores XFF', '2606:4700:4700::1111', '203.0.113.5', '2606:4700:4700::1111'],
    ['ipv6 trusted peer with ipv6 client', '2001:db8::1', '2606:4700:4700::1111, 2001:db8::2', '2606:4700:4700::1111'],
    ['ipv4-mapped peer is normalized', '::ffff:10.0.0.1', undefined, '10.0.0.1'],
    ['ipv4-mapped client is normalized', '10.0.0.1', '::FFFF:203.0.113.5', '203.0.113.5'],
    ['entries are trimmed and lowercased', '10.0.0.1', '  203.0.113.7  ', '203.0.113.7'],
  ];

  for (const [name, peer, forwardedFor, expected] of cases) {
    test(name, () => {
      expect(resolveClientIp(peer, forwardedFor, trusted)).toBe(expected);
    });
  }
});

describe('clientIp middleware', () => {
  test('sets c.var.clientIp from peer and XFF', async () => {
    const ctx = testDeps({ env: { HECTOR_TRUSTED_PROXIES: '10.0.0.0/8' } });
    const app = testApp(ctx, { peer: '10.0.0.1' });
    app.get('/whoami', (c) => c.json({ ip: c.var.clientIp }));
    const res = await app.request('/whoami', { headers: { 'X-Forwarded-For': '203.0.113.9, 10.0.0.2' } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ip: string };
    expect(body.ip).toBe('203.0.113.9');
  });

  test('untrusted peer keeps its own address', async () => {
    const ctx = testDeps({ env: { HECTOR_TRUSTED_PROXIES: '10.0.0.0/8' } });
    const app = testApp(ctx, { peer: '8.8.4.4' });
    app.get('/whoami', (c) => c.json({ ip: c.var.clientIp }));
    const res = await app.request('/whoami', { headers: { 'X-Forwarded-For': '203.0.113.9' } });
    const body = (await res.json()) as { ip: string };
    expect(body.ip).toBe('8.8.4.4');
  });
});

describe('rateLimitKey', () => {
  const cases: [string, string, string][] = [
    ['ipv4 unchanged', '1.2.3.4', '1.2.3.4'],
    ['mapped ipv4 normalized', '::ffff:1.2.3.4', '1.2.3.4'],
    ['ipv6 short form uses its /64', '2001:db8:abcd:12::1', 'ip6:2001:db8:abcd:12::/64'],
    ['ipv6 long form shares the key', '2001:0db8:abcd:0012:ffff::9', 'ip6:2001:db8:abcd:12::/64'],
    ['ipv6 loopback', '::1', 'ip6:0:0:0:0::/64'],
    ['invalid value', 'not-an-ip', 'invalid:not-an-ip'],
    ['invalid value truncated to 64', 'x'.repeat(70), `invalid:${'x'.repeat(64)}`],
  ];

  for (const [name, input, expected] of cases) {
    test(name, () => {
      expect(rateLimitKey(input)).toBe(expected);
    });
  }
});
