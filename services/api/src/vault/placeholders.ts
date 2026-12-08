export interface PlaceholderRef {
  key: string;
  name: string;
  field: string | undefined;
  basic: boolean;
}

export const BASIC_USERNAME_FIELD = 'username';
export const BASIC_PASSWORD_FIELD = 'password';

const NAME = '[a-z0-9][a-z0-9_-]{0,63}';
const FIELD = '[A-Za-z][A-Za-z0-9_]{0,63}';
const PLACEHOLDER = new RegExp(`\\{\\{(?:secret:(${NAME})(?:\\.(${FIELD}))?|basic:(${NAME}))\\}\\}`, 'g');

function refFrom(name: string | undefined, field: string | undefined, basicName: string | undefined): PlaceholderRef {
  if (basicName !== undefined) return { key: `basic:${basicName}`, name: basicName, field: undefined, basic: true };
  const secret = name ?? '';
  return { key: field === undefined ? secret : `${secret}.${field}`, name: secret, field, basic: false };
}

export function placeholderRefs(texts: readonly string[]): PlaceholderRef[] {
  const refs = new Map<string, PlaceholderRef>();
  for (const text of texts) {
    for (const match of text.matchAll(PLACEHOLDER)) {
      const ref = refFrom(match[1], match[2], match[3]);
      refs.set(ref.key, ref);
    }
  }
  return [...refs.values()];
}

export function substitutePlaceholders(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(
    PLACEHOLDER,
    (whole: string, name: string | undefined, field: string | undefined, basicName: string | undefined) =>
      values.get(refFrom(name, field, basicName).key) ?? whole,
  );
}

export function basicCredentials(username: string, password: string): string {
  return Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
}
