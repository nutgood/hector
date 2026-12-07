import { type Cidr, type Config, cidrContains, parseIp } from '@hector/core';
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';

const mappedV4Prefix = '::ffff:';

function normalizeAddress(address: string): string {
  const value = address.trim().toLowerCase();
  if (value.startsWith(mappedV4Prefix)) {
    const mapped = value.slice(mappedV4Prefix.length);
    const parsed = parseIp(mapped);
    if (parsed !== null && parsed.family === 4) {
      return mapped;
    }
  }
  return value;
}

function isTrusted(address: string, trusted: Cidr[]): boolean {
  return trusted.some((cidr) => cidrContains(cidr, address));
}

export function resolveClientIp(peer: string, forwardedFor: string | undefined, trusted: Cidr[]): string {
  const normalizedPeer = normalizeAddress(peer);
  if (!isTrusted(normalizedPeer, trusted)) {
    return normalizedPeer;
  }
  if (forwardedFor === undefined || forwardedFor.trim() === '') {
    return normalizedPeer;
  }
  const entries = forwardedFor.split(',');
  let lastValid = normalizedPeer;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = normalizeAddress(entries[index] ?? '');
    if (parseIp(entry) === null) {
      break;
    }
    if (isTrusted(entry, trusted)) {
      lastValid = entry;
      continue;
    }
    return entry;
  }
  return lastValid;
}

export function clientIp(config: Config, peerAddress: (c: Context<AppEnv>) => string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('clientIp', resolveClientIp(peerAddress(c), c.req.header('X-Forwarded-For'), config.trustedProxies));
    await next();
  };
}
