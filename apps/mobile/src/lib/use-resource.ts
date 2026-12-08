import { errorText } from '@hector/client/format';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

export interface Resource<T> {
  data: T | null;
  error: string | null;
  refreshing: boolean;
  reload: () => Promise<void>;
  refresh: () => void;
  setData: (next: T) => void;
}

export function useResource<T>(load: () => Promise<T>, key = ''): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const loadRef = useRef(load);
  loadRef.current = load;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the key names what the loader fetches, so a new key reloads.
  const reload = useCallback(async (): Promise<void> => {
    try {
      setData(await loadRef.current());
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [key]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  const refresh = useCallback(() => {
    setRefreshing(true);
    void reload().finally(() => setRefreshing(false));
  }, [reload]);

  return { data, error, refreshing, reload, refresh, setData };
}
