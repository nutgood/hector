import { expect, test } from 'bun:test';
import { AllowedHost, HelpUrl, SecretName, SecretRequest } from './vault';

const hosts: Record<string, { input: string; valid: boolean; output?: string }> = {
  'plain hostname': { input: 'caldav.fastmail.com', valid: true },
  'uppercase is normalized': { input: 'API.Example.COM', valid: true, output: 'api.example.com' },
  'one leading wildcard label': { input: '*.fastmail.com', valid: true },
  'punycode top-level label': { input: 'example.xn--p1ai', valid: true },
  'single label': { input: 'intranet', valid: false },
  localhost: { input: 'localhost', valid: false },
  'subdomain of localhost': { input: 'app.localhost', valid: false },
  'wildcard on a top-level label': { input: '*.com', valid: false },
  'two wildcards': { input: '*.*.example.com', valid: false },
  'inner wildcard': { input: 'api.*.example.com', valid: false },
  'bare wildcard': { input: '*', valid: false },
  ipv4: { input: '10.0.0.1', valid: false },
  'ipv4 with wildcard': { input: '*.0.0.1', valid: false },
  ipv6: { input: '[::1]', valid: false },
  'bare ipv6': { input: 'fe80::1', valid: false },
  port: { input: 'example.com:443', valid: false },
  scheme: { input: 'https://example.com', valid: false },
  path: { input: 'example.com/path', valid: false },
  'leading hyphen label': { input: '-bad.example.com', valid: false },
  'empty label': { input: 'example..com', valid: false },
  'trailing dot': { input: 'example.com.', valid: false },
  empty: { input: '', valid: false },
};

for (const [name, tc] of Object.entries(hosts)) {
  test(`allowed host: ${name}`, () => {
    const parsed = AllowedHost.safeParse(tc.input);
    expect(parsed.success).toBe(tc.valid);
    if (parsed.success) expect(parsed.data).toBe(tc.output ?? tc.input);
  });
}

const helpUrls: Record<string, { input: string; valid: boolean }> = {
  https: { input: 'https://app.fastmail.com/settings/security/apppasswords', valid: true },
  http: { input: 'http://example.com/help', valid: false },
  javascript: { input: 'javascript:alert(1)', valid: false },
  data: { input: 'data:text/html,hi', valid: false },
  'embedded credentials': { input: 'https://user:pass@example.com/', valid: false },
  'not a url': { input: 'example.com/help', valid: false },
};

for (const [name, tc] of Object.entries(helpUrls)) {
  test(`help url: ${name}`, () => {
    expect(HelpUrl.safeParse(tc.input).success).toBe(tc.valid);
  });
}

const names: Record<string, { input: string; valid: boolean }> = {
  slug: { input: 'fastmail-app_password', valid: true },
  'max length': { input: 'a'.repeat(64), valid: true },
  'too long': { input: 'a'.repeat(65), valid: false },
  uppercase: { input: 'Fastmail', valid: false },
  'leading hyphen': { input: '-mail', valid: false },
  slash: { input: 'mail/pass', valid: false },
};

for (const [name, tc] of Object.entries(names)) {
  test(`secret name: ${name}`, () => {
    expect(SecretName.safeParse(tc.input).success).toBe(tc.valid);
  });
}

const base = { name: 'mail', purpose: 'Read your calendar', allowedHosts: ['caldav.fastmail.com'] };
const field = { name: 'username', label: 'Username', secret: false };

const requests: Record<string, { input: unknown; valid: boolean }> = {
  password: { input: { ...base, kind: 'password' }, valid: true },
  oauth: { input: { ...base, kind: 'oauth', integration: 'fastmail-calendar' }, valid: true },
  fields: { input: { ...base, kind: 'fields', fields: [field] }, valid: true },
  'fields kind without fields': { input: { ...base, kind: 'fields' }, valid: false },
  'fields on a password': { input: { ...base, kind: 'password', fields: [field] }, valid: false },
  'duplicate field names': { input: { ...base, kind: 'fields', fields: [field, field] }, valid: false },
  'no hosts': { input: { ...base, kind: 'api_key', allowedHosts: [] }, valid: false },
  'private host': { input: { ...base, kind: 'api_key', allowedHosts: ['192.168.1.2'] }, valid: false },
  'http help url': { input: { ...base, kind: 'api_key', helpUrl: 'http://example.com' }, valid: false },
};

for (const [name, tc] of Object.entries(requests)) {
  test(`secret request: ${name}`, () => {
    expect(SecretRequest.safeParse(tc.input).success).toBe(tc.valid);
  });
}
