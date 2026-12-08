import { lookup } from 'node:dns/promises';
import { cidrContains, parseCidr, parseIp } from '@hector/core';

export type HostResolver = (host: string) => Promise<Array<{ address: string; family: number }>>;

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

const BLOCKED_CIDRS = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '224.0.0.0/4',
  '::/128',
  '::1/128',
  'fe80::/10',
  'fc00::/7',
  'ff00::/8',
];

const blockedRanges = BLOCKED_CIDRS.map(parseCidr).filter((cidr) => cidr !== null);

const defaultResolver: HostResolver = (host) => lookup(host, { all: true });

function isBlockedAddress(address: string): boolean {
  const ip = parseIp(address);
  if (ip === null) return true;
  return blockedRanges.some((cidr) => cidrContains(cidr, address));
}

function unbracket(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) return hostname.slice(1, -1);
  return hostname;
}

function assertAllowedPort(url: URL): void {
  const defaultPort = url.protocol === 'https:' ? 443 : 80;
  const port = url.port === '' ? defaultPort : Number(url.port);
  const standard = port === 80 || port === 443;
  const alternative = port >= 8080 && port <= 8443;
  if (!standard && !alternative) {
    throw new SsrfError(`port ${port} is not allowed`);
  }
}

export async function assertPublicUrl(url: string, resolver: HostResolver = defaultResolver): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SsrfError('url is not a valid absolute url');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfError(`scheme ${parsed.protocol} is not allowed`);
  }
  const hostname = unbracket(parsed.hostname.replace(/\.$/, ''));
  if (hostname === '') {
    throw new SsrfError('url has no host');
  }
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new SsrfError(`host ${hostname} is not allowed`);
  }
  assertAllowedPort(parsed);
  const addresses = parseIp(hostname) === null ? (await resolver(hostname)).map((entry) => entry.address) : [hostname];
  if (addresses.length === 0) {
    throw new SsrfError(`host ${hostname} resolves to no address`);
  }
  for (const address of addresses) {
    if (isBlockedAddress(address)) {
      throw new SsrfError(`address ${address} for host ${hostname} is not allowed`);
    }
  }
  return parsed;
}
