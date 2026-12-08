import { createApi, isSignedOutError, sameOriginBaseUrl, type TokenStore } from '@hector/client/api';
import { webDeviceName } from '@hector/client/device-name';
import type { DeviceInput, User } from '@hector/protocol';
import { useSession } from './session';

const cookieSession: TokenStore = {
  load: async () => null,
  save: async () => {},
};

export const api = createApi({
  baseUrl: sameOriginBaseUrl,
  mode: 'web',
  tokenStore: cookieSession,
  onSignedOut: () => useSession.getState().markSignedOut(),
});

export function webDevice(): DeviceInput {
  return { name: webDeviceName(navigator.userAgent), client: 'web' };
}

export async function loadSession(): Promise<User | null> {
  try {
    const { user } = await api.me();
    useSession.getState().signIn(user);
    return user;
  } catch (error) {
    if (isSignedOutError(error)) {
      return null;
    }
    throw error;
  }
}

export async function signOut(): Promise<void> {
  try {
    await api.logout();
  } finally {
    useSession.getState().markSignedOut();
  }
}
