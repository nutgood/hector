import { useEffect, useState } from 'react';
import { api } from './app-context';

async function check(): Promise<boolean> {
  try {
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
