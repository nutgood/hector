import { expect, test } from 'bun:test';
import { AllowedHost, HelpUrl, IntegrationName, OAuthStartQuery, SecretName, SecretRequest } from './vault';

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

const integrationNames: Record<string, { input: string; valid: boolean }> = {
  slug: { input: 'fastmail-calendar', valid: true },
  'single character': { input: 'a', valid: true },
  'max length': { input: 'a'.repeat(64), valid: true },
  'too long': { input: 'a'.repeat(65), valid: false },
  'trailing hyphen': { input: 'calendar-', valid: false },
  'trailing underscore': { input: 'calendar_', valid: false },
  'leading hyphen': { input: '-calendar', valid: false },
};

for (const [name, tc] of Object.entries(integrationNames)) {
  test(`integration name: ${name}`, () => {
    expect(IntegrationName.safeParse(tc.input).success).toBe(tc.valid);
  });
}

const startToken = 'a'.repeat(43);
const startQueries: Record<string, { input: Record<string, string>; valid: boolean }> = {
  'approval only': { input: { approval: '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70' }, valid: true },
  'start token only': { input: { start: startToken }, valid: true },
  both: { input: { approval: '3f1c2b7a-8d4e-4f6a-9b1c-2d3e4f5a6b70', start: startToken }, valid: false },
  neither: { input: {}, valid: false },
  'short start token': { input: { start: 'abc' }, valid: false },
};

for (const [name, tc] of Object.entries(startQueries)) {
  test(`oauth start query: ${name}`, () => {
    expect(OAuthStartQuery.safeParse(tc.input).success).toBe(tc.valid);
  });
}

const base = { name: 'mail', purpose: 'Read your calendar', allowedHosts: ['caldav.fastmail.com'] };
const field = { name: 'username', label: 'Username', secret: false };
const oauth = {
  authorizeUrl: 'https://auth.example.com/authorize',
  tokenUrl: 'https://auth.example.com/token',
  scopes: ['calendar.read'],
  clientId: 'hector-client',
};

const requests: Record<string, { input: unknown; valid: boolean }> = {
  password: { input: { ...base, kind: 'password' }, valid: true },
  oauth: { input: { ...base, kind: 'oauth', integration: 'fastmail-calendar', oauth }, valid: true },
  'oauth with client secret name': {
    input: { ...base, kind: 'oauth', oauth: { ...oauth, clientSecretName: 'calendar-client' } },
    valid: true,
  },
  'oauth kind without provider': { input: { ...base, kind: 'oauth' }, valid: false },
  'provider on a password': { input: { ...base, kind: 'password', oauth }, valid: false },
  'http token url': {
    input: { ...base, kind: 'oauth', oauth: { ...oauth, tokenUrl: 'http://auth.example.com/token' } },
    valid: false,
  },
  'http authorize url': {
    input: { ...base, kind: 'oauth', oauth: { ...oauth, authorizeUrl: 'http://auth.example.com/authorize' } },
    valid: false,
  },
  'ip token url': {
    input: { ...base, kind: 'oauth', oauth: { ...oauth, tokenUrl: 'https://10.0.0.5/token' } },
    valid: false,
  },
  'localhost token url': {
    input: { ...base, kind: 'oauth', oauth: { ...oauth, tokenUrl: 'https://localhost/token' } },
    valid: false,
  },
  'token url with port': {
    input: { ...base, kind: 'oauth', oauth: { ...oauth, tokenUrl: 'https://auth.example.com:8443/token' } },
    valid: false,
  },
  'scope with a space': { input: { ...base, kind: 'oauth', oauth: { ...oauth, scopes: ['a b'] } }, valid: false },
  'unknown provider key': { input: { ...base, kind: 'oauth', oauth: { ...oauth, extra: 1 } }, valid: false },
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
