import type { FetchLike } from '@hector/client/api';
import { createApi } from '@hector/client/api';
import { createServerBoundTokenStore, originOf } from '@hector/client/token-store';
import { fetch as expoFetch } from 'expo/fetch';
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';

const secureKv = {
  get: (key: string) => getItemAsync(key),
  set: (key: string, value: string) => setItemAsync(key, value),
  remove: (key: string) => deleteItemAsync(key),
};

const SERVER_URL_KEY = 'hector.serverUrl';

let serverUrl = '';
const signedOutListeners = new Set<() => void>();

export const tokenStore = createServerBoundTokenStore(secureKv, () => originOf(serverUrl));

const serverUrlReady: Promise<void> = getItemAsync(SERVER_URL_KEY)
  .then((value) => {
    if (value !== null) {
      serverUrl = value;
    }
  })
  .catch(() => undefined);

export function apiReady(): Promise<void> {
  return serverUrlReady;
}

export function savedServerUrl(): Promise<string> {
  return serverUrlReady.then(() => serverUrl);
}

export function currentServerUrl(): string {
  return serverUrl;
}

export async function saveServerUrl(url: string): Promise<void> {
  if (originOf(url) !== originOf(serverUrl) && (await tokenStore.load()) !== null) {
    await tokenStore.save(null);
  }
  serverUrl = url;
  await setItemAsync(SERVER_URL_KEY, url);
}

export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => signedOutListeners.delete(listener);
}

export const api = createApi({
  baseUrl: () => serverUrl,
  mode: 'native',
  tokenStore,
  fetchImpl: expoFetch as unknown as FetchLike,
  onSignedOut: () => {
    for (const listener of signedOutListeners) {
      listener();
    }
  },
});

export interface LiveSocketTarget {
  base: string;
  headers: Record<string, string>;
}

export async function liveSocketTarget(): Promise<LiveSocketTarget> {
  // A WebSocket upgrade can't refresh an expired access token, so a cheap request refreshes it first.
  await api.me();
  await serverUrlReady;
  const tokens = await tokenStore.load();
  return {
    base: serverUrl,
    headers: tokens === null ? {} : { Authorization: `Bearer ${tokens.accessToken}` },
  };
}
