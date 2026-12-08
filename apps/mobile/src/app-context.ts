import type { FetchLike, TokenStore } from '@hector/client/api';
import { createApi, sameOriginBaseUrl } from '@hector/client/api';
import { webDeviceName } from '@hector/client/device-name';
import { createServerBoundTokenStore, originOf } from '@hector/client/token-store';
import type { DeviceInput } from '@hector/protocol';
import { fetch as expoFetch } from 'expo/fetch';
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
import { Platform } from 'react-native';

const secureKv = {
  get: (key: string) => getItemAsync(key),
  set: (key: string, value: string) => setItemAsync(key, value),
  remove: (key: string) => deleteItemAsync(key),
};

const emptyTokenStore: TokenStore = {
  load: async () => null,
  save: async () => {},
};

const isWeb = Platform.OS === 'web';

const SERVER_URL_KEY = 'hector.serverUrl';

let nativeServerUrl = '';

const secureTokenStore = createServerBoundTokenStore(secureKv, () => originOf(nativeServerUrl));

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

export async function saveServerUrl(url: string): Promise<void> {
  if (originOf(url) !== originOf(nativeServerUrl) && (await secureTokenStore.load()) !== null) {
    await secureTokenStore.save(null);
  }
  nativeServerUrl = url;
  await setItemAsync(SERVER_URL_KEY, url);
}

export const api = createApi({
  baseUrl: () => (isWeb ? sameOriginBaseUrl() : nativeServerUrl),
  mode: isWeb ? 'web' : 'native',
  tokenStore: isWeb ? emptyTokenStore : secureTokenStore,
  fetchImpl: isWeb ? undefined : (expoFetch as unknown as FetchLike),
});

export function webDevice(): DeviceInput {
  return { name: webDeviceName(navigator.userAgent), client: 'web' };
}

export interface LiveSocketTarget {
  base: string;
  headers: Record<string, string> | null;
}

export async function liveSocketTarget(): Promise<LiveSocketTarget> {
  // A WebSocket upgrade can't refresh an expired access token, so a cheap request refreshes it first.
  await api.me();
  if (isWeb) {
    return { base: sameOriginBaseUrl(), headers: null };
  }
  await serverUrlReady;
  const tokens = await secureTokenStore.load();
  return {
    base: nativeServerUrl,
    headers: tokens === null ? {} : { Authorization: `Bearer ${tokens.accessToken}` },
  };
}
