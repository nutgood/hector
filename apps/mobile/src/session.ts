import type { User } from '@hector/protocol';
import { useEffect, useState } from 'react';
import { api, apiReady } from './app-context';

async function check(): Promise<boolean> {
  try {
    await apiReady();
    await api.me();
    return true;
  } catch {
    return false;
  }
}

export function useSignedIn(): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    void check().then((value) => {
      if (active) {
        setSignedIn(value);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  return signedIn;
}

export function useMe(): User | null {
  const [user, setUser] = useState<User | null>(null);
  useEffect(() => {
    let active = true;
    api.me().then(
      (data) => {
        if (active) {
          setUser(data.user);
        }
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);
  return user;
}
