import type { DeviceInput } from '@hector/protocol';
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
import { Platform } from 'react-native';
import type { TokenPair, TokenStore } from './api';
import { createApi, sameOriginBaseUrl } from './api';
import { webDeviceName } from './device-name';

const ACCESS_TOKEN_KEY = 'hector.accessToken';
const REFRESH_TOKEN_KEY = 'hector.refreshToken';

async function setOrClear(key: string, value: string | undefined): Promise<void> {
  if (value === undefined) {
    await deleteItemAsync(key);
  } else {
    await setItemAsync(key, value);
  }
}

const emptyTokenStore: TokenStore = {
  load: async () => null,
  save: async () => {},
};

const secureTokenStore: TokenStore = {
  async load(): Promise<TokenPair | null> {
    const [accessToken, refreshToken] = await Promise.all([
      getItemAsync(ACCESS_TOKEN_KEY),
      getItemAsync(REFRESH_TOKEN_KEY),
    ]);
    if (accessToken === null || refreshToken === null) {
      return null;
    }
    return { accessToken, refreshToken };
  },
  async save(tokens: TokenPair | null): Promise<void> {
    await Promise.all([
      setOrClear(ACCESS_TOKEN_KEY, tokens?.accessToken),
      setOrClear(REFRESH_TOKEN_KEY, tokens?.refreshToken),
    ]);
  },
};

const isWeb = Platform.OS === 'web';

const SERVER_URL_KEY = 'hector.serverUrl';

let nativeServerUrl = '';

const serverUrlReady: Promise<void> = isWeb
  ? Promise.resolve()
  : getItemAsync(SERVER_URL_KEY)
      .then((value) => {
        if (value !== null) {
          nativeServerUrl = value;
        }
      })
      .catch(() => undefined);

export function apiReady(): Promise<void> {
  return serverUrlReady;
}

export function setNativeServerUrl(url: string): void {
  nativeServerUrl = url;
}

export function savedServerUrl(): Promise<string> {
  return serverUrlReady.then(() => nativeServerUrl);
}

export function saveServerUrl(url: string): Promise<void> {
  nativeServerUrl = url;
  return setItemAsync(SERVER_URL_KEY, url);
}

export const api = createApi({
  baseUrl: () => (isWeb ? sameOriginBaseUrl() : nativeServerUrl),
  mode: isWeb ? 'web' : 'native',
  tokenStore: isWeb ? emptyTokenStore : secureTokenStore,
});

export function webDevice(): DeviceInput {
  return { name: webDeviceName(navigator.userAgent), client: 'web' };
}
