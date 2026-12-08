import { createHash } from 'node:crypto';

export type TokenKind = 'access' | 'refresh' | 'invite' | 'native_code' | 'runner' | 'runner_poll' | 'egress';

const tokenBytes = 32;

const tokenKinds: { kind: TokenKind; prefix: string; pattern: RegExp }[] = [
  { kind: 'access', prefix: 'hct_a_', pattern: /^hct_a_[A-Za-z0-9_-]{43}$/ },
  { kind: 'refresh', prefix: 'hct_r_', pattern: /^hct_r_[A-Za-z0-9_-]{43}$/ },
  { kind: 'invite', prefix: 'hci_', pattern: /^hci_[A-Za-z0-9_-]{43}$/ },
  { kind: 'runner', prefix: 'hcr_', pattern: /^hcr_[A-Za-z0-9_-]{43}$/ },
  { kind: 'runner_poll', prefix: 'hcp_', pattern: /^hcp_[A-Za-z0-9_-]{43}$/ },
  { kind: 'native_code', prefix: 'hcn_', pattern: /^hcn_[A-Za-z0-9_-]{43}$/ },
  { kind: 'egress', prefix: 'hce_', pattern: /^hce_[A-Za-z0-9_-]{43}$/ },
];

export function generateToken(kind: TokenKind): string {
  const entry = tokenKinds.find((item) => item.kind === kind);
  if (entry === undefined) {
    throw new Error(`unknown token kind: ${kind}`);
  }
  const bytes = new Uint8Array(tokenBytes);
  crypto.getRandomValues(bytes);
  return entry.prefix + Buffer.from(bytes).toString('base64url');
}

export function tokenKind(token: string): TokenKind | null {
  for (const entry of tokenKinds) {
    if (entry.pattern.test(token)) {
      return entry.kind;
    }
  }
  return null;
}

export function hashToken(token: string): Uint8Array {
  return sha256(token);
}

const crockfordAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const recoveryBytes = 10;
const recoveryCodeLength = 16;
const normalizedCodePattern = /^[0-9A-HJKMNP-TV-Z]{16}$/;

export function generateRecoveryCode(): string {
  const bytes = new Uint8Array(recoveryBytes);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < recoveryCodeLength; i++) {
    const bitPos = i * 5;
    const byteIndex = bitPos >> 3;
    const offset = bitPos & 7;
    let window = (bytes[byteIndex] ?? 0) << 8;
    if (byteIndex + 1 < recoveryBytes) {
      window |= bytes[byteIndex + 1] ?? 0;
    }
    code += crockfordAlphabet[(window >> (11 - offset)) & 0x1f] ?? '';
  }
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}-${code.slice(12, 16)}`;
}

export function normalizeRecoveryCode(input: string): string | null {
  const normalized = input
    .toUpperCase()
    .replace(/[-\s]/g, '')
    .replaceAll('O', '0')
    .replaceAll('I', '1')
    .replaceAll('L', '1');
  return normalizedCodePattern.test(normalized) ? normalized : null;
}

export function hashRecoveryCode(normalized: string): Uint8Array {
  return sha256(normalized);
}

function sha256(value: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(value, 'utf8').digest());
}

export function generateRunnerUserCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const code = Array.from(bytes, (byte) => crockfordAlphabet[byte & 31]).join('');
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function normalizeRunnerUserCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[-\s]/g, '').replaceAll('O', '0').replaceAll('I', '1').replaceAll('L', '1');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(code) ? code : null;
}
