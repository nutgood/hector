import { describe, expect, test } from 'bun:test';
import { assertPublicUrl, type HostResolver, resolvePublicAddress, SsrfError } from './ssrf';

interface SsrfCase {
  url: string;
  addresses?: string[];
  blocked: boolean;
}

function resolverFor(addresses: string[]): HostResolver {
  return () => Promise.resolve(addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
}

const PUBLIC_V4 = '93.184.216.34';
const PUBLIC_V6 = '2606:4700::1111';

const cases: Record<string, SsrfCase> = {
  'public ipv4': { url: 'http://example.test/path?a=b', addresses: [PUBLIC_V4], blocked: false },
  'public ipv6': { url: 'https://example.test/', addresses: [PUBLIC_V6], blocked: false },
  'loopback 127/8': { url: 'http://host.test/', addresses: ['127.0.0.1'], blocked: true },
  'loopback odd': { url: 'http://host.test/', addresses: ['127.5.6.7'], blocked: true },
  'private 10/8': { url: 'http://host.test/', addresses: ['10.0.0.1'], blocked: true },
  'private 172.16/12': { url: 'http://host.test/', addresses: ['172.16.9.9'], blocked: true },
  'private 172.16 upper': { url: 'http://host.test/', addresses: ['172.31.255.255'], blocked: true },
  'public near 172.16': { url: 'http://host.test/', addresses: ['172.15.0.1'], blocked: false },
  'private 192.168/16': { url: 'http://host.test/', addresses: ['192.168.9.9'], blocked: true },
  'link-local v4': { url: 'http://host.test/', addresses: ['169.254.169.254'], blocked: true },
  'cgnat 100.64/10': { url: 'http://host.test/', addresses: ['100.64.0.1'], blocked: true },
  'cgnat upper': { url: 'http://host.test/', addresses: ['100.127.255.255'], blocked: true },
  'public near cgnat': { url: 'http://host.test/', addresses: ['100.63.0.1'], blocked: false },
  'zero net': { url: 'http://host.test/', addresses: ['0.0.0.0'], blocked: true },
  'multicast v4': { url: 'http://host.test/', addresses: ['224.0.0.5'], blocked: true },
  'v6 loopback': { url: 'http://host.test/', addresses: ['::1'], blocked: true },
  'v6 unspecified': { url: 'http://host.test/', addresses: ['::'], blocked: true },
  'v6 link-local': { url: 'http://host.test/', addresses: ['fe80::1'], blocked: true },
  'v6 ula fc': { url: 'http://host.test/', addresses: ['fc00::1'], blocked: true },
  'v6 ula fd': { url: 'http://host.test/', addresses: ['fd12:3456:789a::1'], blocked: true },
  'v6 multicast': { url: 'http://host.test/', addresses: ['ff02::1'], blocked: true },
  'mapped loopback': { url: 'http://host.test/', addresses: ['::ffff:127.0.0.1'], blocked: true },
  'mapped private': { url: 'http://host.test/', addresses: ['::ffff:192.168.1.1'], blocked: true },
  'mapped public': { url: 'http://host.test/', addresses: ['::ffff:93.184.216.34'], blocked: false },
  'mixed records': { url: 'http://host.test/', addresses: [PUBLIC_V4, '10.1.2.3'], blocked: true },
  'no records': { url: 'http://host.test/', addresses: [], blocked: true },
  localhost: { url: 'http://localhost/x', addresses: [PUBLIC_V4], blocked: true },
  'sub of localhost': { url: 'http://api.localhost/', addresses: [PUBLIC_V4], blocked: true },
  'bad scheme ftp': { url: 'ftp://example.test/', addresses: [PUBLIC_V4], blocked: true },
  'bad scheme file': { url: 'file:///etc/passwd', addresses: [], blocked: true },
  'bad port 9': { url: 'http://example.test:9/', addresses: [PUBLIC_V4], blocked: true },
  'bad port redis': { url: 'https://example.test:6379/', addresses: [PUBLIC_V4], blocked: true },
  'port 8444 rejected': { url: 'http://example.test:8444/', addresses: [PUBLIC_V4], blocked: true },
  'port 8080 allowed': { url: 'http://example.test:8080/', addresses: [PUBLIC_V4], blocked: false },
  'port 8443 allowed': { url: 'http://example.test:8443/', addresses: [PUBLIC_V4], blocked: false },
  'explicit 443 allowed': { url: 'https://example.test:443/x', addresses: [PUBLIC_V6], blocked: false },
  'literal v6 loopback': { url: 'http://[::1]/', blocked: true },
  'literal v6 public': { url: 'https://[2606:4700::1111]/', blocked: false },
  'literal mapped loopback': { url: 'http://[::ffff:127.0.0.1]/', blocked: true },
};

describe('assertPublicUrl', () => {
  for (const [name, tc] of Object.entries(cases)) {
    test(name, async () => {
      const resolver = resolverFor(tc.addresses ?? []);
      if (tc.blocked) {
        let thrown: unknown;
        try {
          await assertPublicUrl(tc.url, resolver);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(SsrfError);
      } else {
        const url = await assertPublicUrl(tc.url, resolver);
        expect(url.href).toBe(new URL(tc.url).href);
      }
    });
  }
});

const pinCases: Record<
  string,
  { host: string; addresses: string[]; pinned: { address: string; family: 4 | 6 } | null }
> = {
  'public v4 pins the first address': {
    host: 'api.example.test',
    addresses: [PUBLIC_V4, '1.1.1.1'],
    pinned: { address: PUBLIC_V4, family: 4 },
  },
  'public v6': { host: 'api.example.test', addresses: [PUBLIC_V6], pinned: { address: PUBLIC_V6, family: 6 } },
  'one private address refuses all': { host: 'api.example.test', addresses: [PUBLIC_V4, '10.0.0.5'], pinned: null },
  loopback: { host: 'api.example.test', addresses: ['127.0.0.1'], pinned: null },
  'ip literal private': { host: '192.168.1.1', addresses: [], pinned: null },
  'ip literal public': { host: PUBLIC_V4, addresses: [], pinned: { address: PUBLIC_V4, family: 4 } },
  localhost: { host: 'localhost', addresses: [PUBLIC_V4], pinned: null },
  'no addresses': { host: 'api.example.test', addresses: [], pinned: null },
};

for (const [name, tc] of Object.entries(pinCases)) {
  test(`resolvePublicAddress: ${name}`, async () => {
    const result = resolvePublicAddress(tc.host, resolverFor(tc.addresses));
    if (tc.pinned === null) {
      await expect(result).rejects.toBeInstanceOf(SsrfError);
    } else {
      expect(await result).toEqual(tc.pinned);
    }
  });
}
