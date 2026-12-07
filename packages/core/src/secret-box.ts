const version = 0x01;
const ivBytes = 12;
const keyBytes = 32;
const tagBytes = 16;

const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/;

export function secretKeyBytes(value: string): Uint8Array | null {
  if (!base64Pattern.test(value)) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64');
  if (Buffer.from(bytes).toString('base64') !== value) {
    return null;
  }
  return new Uint8Array(bytes);
}

export async function importSecretKey(base64: string): Promise<CryptoKey> {
  const bytes = secretKeyBytes(base64);
  if (bytes === null || bytes.length !== keyBytes) {
    throw new Error('secret key must be base64 of exactly 32 bytes');
  }
  return crypto.subtle.importKey('raw', new Uint8Array(bytes), { name: 'AES-GCM', length: keyBytes * 8 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function seal(plaintext: string, key: CryptoKey): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(ivBytes));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  const sealed = new Uint8Array(1 + ivBytes + ciphertext.byteLength);
  sealed[0] = version;
  sealed.set(iv, 1);
  sealed.set(new Uint8Array(ciphertext), 1 + ivBytes);
  return sealed;
}

export async function open(sealed: Uint8Array, key: CryptoKey): Promise<string> {
  if (sealed.length < 1 + ivBytes + tagBytes) {
    throw new Error('sealed secret is truncated');
  }
  if (sealed[0] !== version) {
    throw new Error(`unknown secret box version ${String(sealed[0])}`);
  }
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(sealed.subarray(1, 1 + ivBytes)) },
      key,
      new Uint8Array(sealed.subarray(1 + ivBytes)),
    );
  } catch {
    throw new Error('sealed secret failed authentication');
  }
  return new TextDecoder().decode(plaintext);
}
