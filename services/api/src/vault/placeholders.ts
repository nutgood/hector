export interface PlaceholderRef {
  key: string;
  name: string;
  field: string | undefined;
}

const PLACEHOLDER = /\{\{secret:([a-z0-9][a-z0-9_-]{0,63})(?:\.([A-Za-z][A-Za-z0-9_]{0,63}))?\}\}/g;

function refFrom(name: string, field: string | undefined): PlaceholderRef {
  return { key: field === undefined ? name : `${name}.${field}`, name, field };
}

export function placeholderRefs(texts: readonly string[]): PlaceholderRef[] {
  const refs = new Map<string, PlaceholderRef>();
  for (const text of texts) {
    for (const match of text.matchAll(PLACEHOLDER)) {
      const ref = refFrom(match[1] ?? '', match[2]);
      refs.set(ref.key, ref);
    }
  }
  return [...refs.values()];
}

export function substitutePlaceholders(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(PLACEHOLDER, (whole, name: string, field: string | undefined) => {
    return values.get(refFrom(name, field).key) ?? whole;
  });
}
