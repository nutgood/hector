import type { Config } from '@hector/core';
import type { SessionInfo } from '@hector/protocol';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { accessCookieName, refreshCookieName } from '../http/cookie-names';
import type { AppEnv } from '../http/env';
import type { IssuedSession } from './store';

export function sessionInfo(session: IssuedSession): SessionInfo {
  const base = {
    deviceId: session.deviceId,
    accessExpiresAt: session.accessExpiresAt.toISOString(),
    refreshExpiresAt: session.refreshExpiresAt.toISOString(),
  };
  if (session.client === 'web') {
    return base;
  }
  return { ...base, accessToken: session.accessToken, refreshToken: session.refreshToken };
}

function cookieSecure(config: Config): boolean {
  return config.publicUrl.startsWith('https:');
}

function maxAgeSeconds(expiresAt: Date, now: Date): number {
  return Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000));
}

function cookieAttributes(config: Config, maxAge: number) {
  return {
    httpOnly: true,
    secure: cookieSecure(config),
    sameSite: 'Strict' as const,
    path: '/',
    maxAge,
  };
}

export function setSessionCookies(c: Context<AppEnv>, config: Config, session: IssuedSession, now: Date): void {
  setCookie(
    c,
    accessCookieName(config),
    session.accessToken,
    cookieAttributes(config, maxAgeSeconds(session.accessExpiresAt, now)),
  );
  setCookie(
    c,
    refreshCookieName(config),
    session.refreshToken,
    cookieAttributes(config, maxAgeSeconds(session.refreshExpiresAt, now)),
  );
}

export function clearSessionCookies(c: Context<AppEnv>, config: Config): void {
  deleteCookie(c, accessCookieName(config), {
    httpOnly: true,
    secure: cookieSecure(config),
    sameSite: 'Strict',
    path: '/',
  });
  deleteCookie(c, refreshCookieName(config), {
    httpOnly: true,
    secure: cookieSecure(config),
    sameSite: 'Strict',
    path: '/',
  });
}

const bearerPattern = /^Bearer (\S+)$/;

export function readAccessToken(
  c: Context<AppEnv>,
  config: Config,
): { token: string; via: 'bearer' | 'cookie' } | null {
  const authorization = c.req.header('Authorization');
  if (authorization !== undefined) {
    const match = bearerPattern.exec(authorization);
    const token = match?.[1];
    if (match === null || token === undefined) {
      return null;
    }
    return { token, via: 'bearer' };
  }
  const cookie = getCookie(c, accessCookieName(config));
  if (cookie === undefined || cookie === '') {
    return null;
  }
  return { token: cookie, via: 'cookie' };
}

export function readRefreshCookie(c: Context<AppEnv>, config: Config): string | null {
  const cookie = getCookie(c, refreshCookieName(config));
  if (cookie === undefined || cookie === '') {
    return null;
  }
  return cookie;
}
