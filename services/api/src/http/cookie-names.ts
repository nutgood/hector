import type { Config } from '@hector/core';

const hostPrefix = '__Host-';

function prefixed(config: Config, name: string): string {
  return config.publicUrl.startsWith('https:') ? `${hostPrefix}${name}` : name;
}

export function accessCookieName(config: Config): string {
  return prefixed(config, 'hector_at');
}

export function refreshCookieName(config: Config): string {
  return prefixed(config, 'hector_rt');
}

export function oauthStateCookieName(config: Config): string {
  return prefixed(config, 'hector_oauth');
}

export const SESSION_COOKIE_NAMES: readonly string[] = [
  `${hostPrefix}hector_at`,
  `${hostPrefix}hector_rt`,
  'hector_at',
  'hector_rt',
];
