export const TUNNEL_PORT = 443;

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const OUTBOUND_MANAGED = new Set(['host', 'content-length', 'accept-encoding']);
const INBOUND_MANAGED = new Set(['content-length']);
const UNSAFE_HEADER_VALUE = /[\r\n\0]/;

export function normalizeHost(host: string): string {
  const lower = host.toLowerCase().replace(/\.$/, '');
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
}

export function hostMatches(host: string, pattern: string): boolean {
  const target = normalizeHost(host);
  const normalized = normalizeHost(pattern);
  if (!normalized.startsWith('*.')) return target === normalized;
  const suffix = normalized.slice(1);
  if (!target.endsWith(suffix)) return false;
  const label = target.slice(0, -suffix.length);
  return label.length > 0 && !label.includes('.');
}

export function hostAllowed(host: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => hostMatches(host, pattern));
}

function connectionListed(value: string | undefined): Set<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item !== ''),
  );
}

function headerValue(pairs: readonly (readonly [string, string])[], name: string): string | undefined {
  return pairs.find(([key]) => key.toLowerCase() === name)?.[1];
}

function keepHeaders(pairs: readonly (readonly [string, string])[], managed: ReadonlySet<string>): [string, string][] {
  const listed = connectionListed(headerValue(pairs, 'connection'));
  return pairs
    .filter(([name]) => {
      const lower = name.toLowerCase();
      return !HOP_BY_HOP.has(lower) && !listed.has(lower) && !managed.has(lower);
    })
    .map(([name, value]) => [name, value]);
}

export function outboundHeaders(headers: Readonly<Record<string, string>>): [string, string][] {
  return [...keepHeaders(Object.entries(headers), OUTBOUND_MANAGED), ['accept-encoding', 'identity']];
}

export function inboundHeaders(rawHeaders: readonly string[]): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) pairs.push([rawHeaders[i] ?? '', rawHeaders[i + 1] ?? '']);
  return keepHeaders(pairs, INBOUND_MANAGED);
}

export function isSafeHeaderValue(value: string): boolean {
  return !UNSAFE_HEADER_VALUE.test(value);
}

export type TargetVerdict = { ok: true; url: URL; trusted: boolean } | { ok: false };

export function checkFetchTarget(raw: string, trustedOrigins: readonly string[]): TargetVerdict {
  if (!URL.canParse(raw)) return { ok: false };
  const url = new URL(raw);
  if (url.username !== '' || url.password !== '' || url.hostname === '') return { ok: false };
  if (trustedOrigins.includes(url.origin)) return { ok: true, url, trusted: true };
  const port = url.port === '' ? TUNNEL_PORT : Number(url.port);
  return url.protocol === 'https:' && port === TUNNEL_PORT ? { ok: true, url, trusted: false } : { ok: false };
}

export type Authority = { host: string; port: number };

export function parseAuthority(value: string): Authority | null {
  const match = /^(\[[0-9a-fA-F:.]+\]|[^:[\]/@\s]+):(\d{1,5})$/.exec(value);
  if (match === null) return null;
  const port = Number(match[2]);
  if (port < 1 || port > 65535) return null;
  return { host: normalizeHost(match[1] ?? ''), port };
}

export function isTrustedAuthority(authority: string, trustedOrigins: readonly string[]): boolean {
  return trustedOrigins.some((origin) => URL.canParse(origin) && new URL(origin).host === authority);
}
