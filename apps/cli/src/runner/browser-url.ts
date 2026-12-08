import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Outcome } from './outcome';

const LOCAL_PREFIXES = ['localhost', '127.0.0.1', '0.0.0.0', '[::1]'];
const ABOUT_BLANK = 'about:blank';

const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8, 'ipv4');
loopback.addSubnet('0.0.0.0', 8, 'ipv4');
loopback.addSubnet('::', 96, 'ipv6');

// Mirrors Playwright's checkUrlAndNavigate so the guard judges the URL the browser will actually open.
export function normalizeBrowserUrl(raw: string): string {
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) || /^(about|data|blob|javascript):/i.test(raw);
  if (hasScheme) return raw;
  return LOCAL_PREFIXES.some((prefix) => raw.startsWith(prefix)) ? `http://${raw}` : `https://${raw}`;
}

function bareHost(hostname: string): string {
  const unbracketed = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  const host = unbracketed.replace(/\.+$/, '').toLowerCase();
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped === null) return host;
  const high = Number.parseInt(mapped[1] ?? '0', 16);
  const low = Number.parseInt(mapped[2] ?? '0', 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

function interfaceAddresses(): Set<string> {
  const addresses = new Set<string>();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) addresses.add(entry.address.split('%')[0]?.toLowerCase() ?? '');
  }
  return addresses;
}

export function isRunnerLocalHost(hostname: string, ownAddresses: Set<string> = interfaceAddresses()): boolean {
  const host = bareHost(hostname);
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const family = isIP(host);
  if (family === 0) return false;
  if (loopback.check(host, family === 4 ? 'ipv4' : 'ipv6')) return true;
  return ownAddresses.has(host);
}

export type UrlVerdict = { ok: true; url: string } | { ok: false; reason: string };

export function checkBrowserUrl(raw: string, trustedOrigins: readonly string[] = []): UrlVerdict {
  const normalized = normalizeBrowserUrl(raw.trim());
  if (normalized === ABOUT_BLANK) return { ok: true, url: normalized };
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return { ok: false, reason: 'URL is not valid' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'Only http and https URLs can be opened' };
  }
  if (trustedOrigins.includes(url.origin)) return { ok: true, url: url.href };
  if (isRunnerLocalHost(url.hostname)) {
    return { ok: false, reason: 'Addresses on the runner itself cannot be opened' };
  }
  return { ok: true, url: url.href };
}

function urlField(tool: string): string | undefined {
  return tool === 'browser_navigate' || tool === 'browser_tabs' ? 'url' : undefined;
}

export type GuardedInput = { ok: true; value: Record<string, unknown> } | Extract<Outcome, { ok: false }>;

export function guardBrowserInput(
  tool: string,
  input: Record<string, unknown>,
  trustedOrigins: readonly string[],
): GuardedInput {
  const field = urlField(tool);
  const raw = field === undefined ? undefined : input[field];
  if (field === undefined || raw === undefined) return { ok: true, value: input };
  if (typeof raw !== 'string')
    return { ok: false, error: { code: 'invalid_request', message: 'url must be a string' } };
  const verdict = checkBrowserUrl(raw, trustedOrigins);
  if (!verdict.ok) return { ok: false, error: { code: 'browser_url_blocked', message: verdict.reason } };
  return { ok: true, value: { ...input, [field]: verdict.url } };
}
