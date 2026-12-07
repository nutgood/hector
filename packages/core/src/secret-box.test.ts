import { expect, test } from 'bun:test';
import { importSecretKey, open, seal, secretKeyBytes } from './secret-box';

const keyA = 'QEb0qMe4/eyM+9uAoJICUwa23GwTft4N8y1dAmK/OjA=';
const keyB = Buffer.alloc(32, 9).toString('base64');

function errorCodeOf(err: unknown): string | undefined {
  return err instanceof Error ? err.message : undefined;
}

async function captureError(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn();
  } catch (err) {
    return errorCodeOf(err);
  }
  return undefined;
}

test('a sealed secret opens with the same key', async () => {
  const key = await importSecretKey(keyA);
  const sealed = await seal('sk-topsecret-123', key);
  expect(sealed[0]).toBe(0x01);
  expect(sealed.length).toBe(1 + 12 + 'sk-topsecret-123'.length + 16);
  expect(await open(sealed, key)).toBe('sk-topsecret-123');
});

test('sealing twice produces different bytes but opens to the same plaintext', async () => {
  const key = await importSecretKey(keyA);
  const first = await seal('same', key);
  const second = await seal('same', key);
  expect(Buffer.from(first).equals(Buffer.from(second))).toBe(false);
  expect(await open(first, key)).toBe(await open(second, key));
});

test('an empty plaintext round-trips', async () => {
  const key = await importSecretKey(keyA);
  expect(await open(await seal('', key), key)).toBe('');
});

test('a sealed secret does not contain the plaintext', async () => {
  const key = await importSecretKey(keyA);
  const plaintext = 'sk-abcdefghijklmnop';
  const sealed = await seal(plaintext, key);
  expect(Buffer.from(sealed).includes(Buffer.from(plaintext))).toBe(false);
});

test('a sealed secret opened with another key throws', async () => {
  const sealed = await seal('payload', await importSecretKey(keyA));
  const otherKey = await importSecretKey(keyB);
  const message = await captureError(() => open(sealed, otherKey));
  expect(message).toBe('sealed secret failed authentication');
});

const tamperCases: [string, (sealed: Uint8Array) => Uint8Array][] = [
  [
    'ciphertext byte flipped',
    (sealed) => {
      const copy = Uint8Array.from(sealed);
      const index = copy.length - 1;
      copy[index] = (copy[index] ?? 0) ^ 0xff;
      return copy;
    },
  ],
  [
    'iv byte flipped',
    (sealed) => {
      const copy = Uint8Array.from(sealed);
      copy[1] = (copy[1] ?? 0) ^ 0x01;
      return copy;
    },
  ],
  ['trailing byte removed', (sealed) => Uint8Array.from(sealed.subarray(0, sealed.length - 1))],
];

for (const [name, tamper] of tamperCases) {
  test(`a sealed secret with ${name} throws`, async () => {
    const key = await importSecretKey(keyA);
    const sealed = await seal('payload', key);
    const message = await captureError(() => open(tamper(sealed), key));
    expect(message).toBeDefined();
  });
}

test('an unknown version throws before decrypting', async () => {
  const key = await importSecretKey(keyA);
  const sealed = await seal('payload', key);
  const copy = Uint8Array.from(sealed);
  copy[0] = 0x02;
  expect(await captureError(() => open(copy, key))).toBe('unknown secret box version 2');
});

test('a truncated sealed secret throws', async () => {
  const key = await importSecretKey(keyA);
  expect(await captureError(() => open(new Uint8Array(20), key))).toBe('sealed secret is truncated');
});

test('importSecretKey accepts canonical base64 of 32 bytes', async () => {
  const key = await importSecretKey(keyA);
  expect(key.type).toBe('secret');
  expect(key.algorithm.name).toBe('AES-GCM');
});

const badKeys: [string, string][] = [
  ['not base64', 'not base64!'],
  ['not canonical', 'AB=='],
  ['too short', Buffer.alloc(31, 7).toString('base64')],
  ['too long', Buffer.alloc(33, 7).toString('base64')],
  ['empty', ''],
];

for (const [name, value] of badKeys) {
  test(`importSecretKey rejects ${name}`, async () => {
    expect(await captureError(() => importSecretKey(value))).toBe('secret key must be base64 of exactly 32 bytes');
  });
}

test('secretKeyBytes decodes canonical base64 and rejects the rest', () => {
  expect(secretKeyBytes(keyA)?.length).toBe(32);
  expect(secretKeyBytes('AB==')).toBeNull();
  expect(secretKeyBytes('%%%')).toBeNull();
});
