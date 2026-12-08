import { errorText } from '@hector/client/format';
import { type DependencyList, useCallback, useEffect, useRef, useState } from 'react';

export type Resource<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (update: T | null | ((current: T | null) => T | null)) => void;
};

export function useResource<T>(load: () => Promise<T>, deps: DependencyList, enabled = true): Resource<T> {
  const [data, setDataState] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const generation = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    try {
      const next = await loadRef.current();
      if (mine === generation.current) {
        setDataState(next);
        setError(null);
      }
    } catch (cause) {
      if (mine === generation.current) setError(errorText(cause));
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void reload();
    return () => {
      generation.current += 1;
    };
  }, [enabled, reload, ...deps]);

  const setData = useCallback((update: T | null | ((current: T | null) => T | null)) => {
    setDataState((current) =>
      typeof update === 'function' ? (update as (current: T | null) => T | null)(current) : update,
    );
  }, []);

  return { data, error, loading, reload, setData };
}
