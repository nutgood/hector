import { isSignedOutError } from '@hector/client/api';
import type { User } from '@hector/protocol';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, apiReady, onSignedOut, tokenStore } from './app-context';

export type SessionStatus = 'loading' | 'signedOut' | 'signedIn';

export interface Session {
  status: SessionStatus;
  user: User | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

type Restored = { status: 'signedIn' | 'signedOut'; user: User | null };

async function restoreSession(): Promise<Restored> {
  try {
    await apiReady();
    if ((await tokenStore.load()) === null) {
      return { status: 'signedOut', user: null };
    }
  } catch {
    return { status: 'signedOut', user: null };
  }
  try {
    return { status: 'signedIn', user: (await api.me()).user };
  } catch (cause) {
    return isSignedOutError(cause) ? { status: 'signedOut', user: null } : { status: 'signedIn', user: null };
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<User | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    const restored = await restoreSession();
    setUser(restored.user);
    setStatus(restored.status);
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    await api.logout().catch(() => undefined);
    await tokenStore.save(null).catch(() => undefined);
    setUser(null);
    setStatus('signedOut');
  }, []);

  useEffect(() => {
    void refresh();
    return onSignedOut(() => {
      setUser(null);
      setStatus('signedOut');
    });
  }, [refresh]);

  const value = useMemo(() => ({ status, user, refresh, signOut }), [status, user, refresh, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (session === null) {
    throw new Error('useSession must be used inside a SessionProvider');
  }
  return session;
}
