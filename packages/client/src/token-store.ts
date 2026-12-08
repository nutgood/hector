import type { TokenPair, TokenStore } from './api';

const ACCESS_TOKEN_KEY = 'hector.accessToken';
const REFRESH_TOKEN_KEY = 'hector.refreshToken';
const ORIGIN_KEY = 'hector.tokenOrigin';

export type SecretKv = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
};

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function createServerBoundTokenStore(kv: SecretKv, currentOrigin: () => string): TokenStore {
  return {
    async load(): Promise<TokenPair | null> {
      const [accessToken, refreshToken, storedOrigin] = await Promise.all([
        kv.get(ACCESS_TOKEN_KEY),
        kv.get(REFRESH_TOKEN_KEY),
        kv.get(ORIGIN_KEY),
      ]);
      if (accessToken === null || refreshToken === null || storedOrigin === null || storedOrigin !== currentOrigin()) {
        return null;
      }
      return { accessToken, refreshToken };
    },
    async save(tokens: TokenPair | null): Promise<void> {
      if (tokens === null) {
        await Promise.all([kv.remove(ACCESS_TOKEN_KEY), kv.remove(REFRESH_TOKEN_KEY), kv.remove(ORIGIN_KEY)]);
        return;
      }
      await Promise.all([
        kv.set(ACCESS_TOKEN_KEY, tokens.accessToken),
        kv.set(REFRESH_TOKEN_KEY, tokens.refreshToken),
        kv.set(ORIGIN_KEY, currentOrigin()),
      ]);
    },
  };
}
