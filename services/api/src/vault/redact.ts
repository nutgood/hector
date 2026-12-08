export const MIN_REDACTED_LENGTH = 6;

export interface RedactionEntry {
  handle: string;
  values: string[];
}

export interface Redactor {
  text(value: string): string;
  value(value: unknown): unknown;
}

function replacementPairs(entries: RedactionEntry[]): [string, string][] {
  const pairs = new Map<string, string>();
  for (const entry of entries) {
    for (const value of entry.values) {
      if (value.length >= MIN_REDACTED_LENGTH && !pairs.has(value)) pairs.set(value, entry.handle);
    }
  }
  return [...pairs.entries()].sort(([a], [b]) => b.length - a.length);
}

export function createRedactor(entries: RedactionEntry[]): Redactor {
  const pairs = replacementPairs(entries);
  const text = (value: string): string => {
    let result = value;
    for (const [secret, handle] of pairs) {
      if (result.includes(secret)) result = result.split(secret).join(handle);
    }
    return result;
  };
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [text(key), walk(entry)]));
    }
    return value;
  };
  return { text: pairs.length === 0 ? (value) => value : text, value: pairs.length === 0 ? (value) => value : walk };
}
