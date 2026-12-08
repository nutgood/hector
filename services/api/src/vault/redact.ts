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

export interface StreamRedactor {
  push(chunk: Uint8Array): Buffer;
  flush(): Buffer;
}

function replaceBytes(input: Buffer, needle: Buffer, replacement: Buffer): Buffer {
  let index = input.indexOf(needle);
  if (index === -1) return input;
  const parts: Buffer[] = [];
  let start = 0;
  while (index !== -1) {
    parts.push(input.subarray(start, index), replacement);
    start = index + needle.length;
    index = input.indexOf(needle, start);
  }
  parts.push(input.subarray(start));
  return Buffer.concat(parts);
}

export function createStreamRedactor(entries: RedactionEntry[]): StreamRedactor {
  const pairs = replacementPairs(entries).map(
    ([secret, handle]) => [Buffer.from(secret), Buffer.from(handle)] as const,
  );
  // A value split across two chunks is only caught if its prefix is held back until the next chunk arrives.
  const holdBack = Math.max(0, ...pairs.map(([secret]) => secret.length - 1));
  let carry: Buffer = Buffer.alloc(0);
  const redact = (input: Buffer): Buffer =>
    pairs.reduce((result, [secret, handle]) => replaceBytes(result, secret, handle), input);
  return {
    push(chunk) {
      const output = redact(Buffer.concat([carry, chunk]));
      const cut = Math.max(0, output.length - holdBack);
      carry = output.subarray(cut);
      return output.subarray(0, cut);
    },
    flush() {
      const rest = carry;
      carry = Buffer.alloc(0);
      return rest;
    },
  };
}
