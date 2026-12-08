export type Guard<T> = (value: unknown) => value is T;

export const isBoolean: Guard<boolean> = (value): value is boolean => typeof value === 'boolean';

export const isFiniteNumber: Guard<number> = (value): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function getLocalStorageItem<T>(key: string, guard: Guard<T>): T | null {
  const raw = storage()?.getItem(key) ?? null;
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return guard(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function setLocalStorageItem<T>(key: string, value: T): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {}
}

export function removeLocalStorageItem(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {}
}
