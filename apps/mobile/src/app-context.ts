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

export const api = createApi({
  baseUrl: isWeb ? sameOriginBaseUrl() : '',
  mode: isWeb ? 'web' : 'native',
  tokenStore: isWeb ? emptyTokenStore : secureTokenStore,
});

export function webDevice(): DeviceInput {
  return { name: webDeviceName(navigator.userAgent), client: 'web' };
}
