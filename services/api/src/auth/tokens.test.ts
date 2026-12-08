import { describe, expect, test } from 'bun:test';
import {
  generateRecoveryCode,
  generateRunnerUserCode,
  generateToken,
  hashRecoveryCode,
  hashToken,
  normalizeRecoveryCode,
  normalizeRunnerUserCode,
  type TokenKind,
  tokenKind,
} from './tokens';

const allKinds: readonly TokenKind[] = [
  'access',
  'refresh',
  'invite',
  'native_code',
  'runner',
  'runner_poll',
  'egress',
];

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

describe('generateToken and tokenKind', () => {
  const prefixes: Record<TokenKind, string> = {
    access: 'hct_a_',
    refresh: 'hct_r_',
    invite: 'hci_',
    native_code: 'hcn_',
    runner: 'hcr_',
    runner_poll: 'hcp_',
    egress: 'hce_',
  };

  for (const kind of allKinds) {
    test(`${kind} tokens have the right prefix, length and charset, and round-trip`, () => {
      const prefix = prefixes[kind];
      for (let i = 0; i < 50; i++) {
        const token = generateToken(kind);
        expect(token.startsWith(prefix)).toBe(true);
        expect(token.length).toBe(prefix.length + 43);
        expect(token).toMatch(new RegExp(`^${prefix}[A-Za-z0-9_-]{43}$`));
        expect(tokenKind(token)).toBe(kind);
      }
    });
  }

  test('1000 generated tokens per kind are all distinct', () => {
    for (const kind of allKinds) {
      const seen = new Set<string>();
      for (let i = 0; i < 1000; i++) {
        seen.add(generateToken(kind));
      }
      expect(seen.size).toBe(1000);
    }
  });

  const body43 = 'A'.repeat(43);
  const invalidCases: [string, string][] = [
    ['wrong prefix', `hct_b_${body43}`],
    ['near-miss prefix', `hct_aa_${'A'.repeat(42)}`],
    ['42 body characters', `hct_a_${'A'.repeat(42)}`],
    ['44 body characters', `hct_a_${'A'.repeat(44)}`],
    ['plus character', `hct_a_${'A'.repeat(42)}+`],
    ['slash character', `hct_a_${'A'.repeat(42)}/`],
    ['prefix only', 'hci_'],
    ['empty string', ''],
    ['no prefix', body43],
  ];
  for (const [name, token] of invalidCases) {
    test(`tokenKind returns null for ${name}`, () => {
      expect(tokenKind(token)).toBeNull();
    });
  }

  test('tokenKind distinguishes every kind from every prefix', () => {
    for (const kind of allKinds) {
      for (const other of allKinds) {
        const token = generateToken(other);
        if (kind === other) {
          expect(tokenKind(token)).toBe(kind);
        } else {
          expect(tokenKind(token)).not.toBe(kind);
        }
      }
    }
  });
});

describe('hashToken', () => {
  test('is deterministic, 32 bytes, and differs for different inputs', () => {
    const first = hashToken('hct_a_repeated');
    const second = hashToken('hct_a_repeated');
    expect(hex(first)).toBe(hex(second));
    expect(first.length).toBe(32);
    expect(hex(hashToken('hct_a_other'))).not.toBe(hex(first));
  });

  test('matches the known SHA-256 vector for "abc"', () => {
    expect(hex(hashToken('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('generateRecoveryCode', () => {
  test('has the 4x4 Crockford display format', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateRecoveryCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    }
  });

  test('1000 generated codes are all distinct', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      seen.add(generateRecoveryCode());
    }
    expect(seen.size).toBe(1000);
  });
});

describe('normalizeRecoveryCode', () => {
  const cases: [string, string, string | null][] = [
    ['lowercase and dashes', 'abcd-efgh-jkmn-pq01', 'ABCDEFGHJKMNPQ01'],
    ['whitespace of all kinds', 'abcd efgh\tjkmn\npq01', 'ABCDEFGHJKMNPQ01'],
    ['missing dashes', 'abcdefghjkmnpq01', 'ABCDEFGHJKMNPQ01'],
    ['crockford O I L mapping', 'o1l1-o0i1-llii-oo00', '0111001111110000'],
    ['U is rejected', 'ubcdefghjkmnpq01', null],
    ['15 characters is rejected', 'abcdefghjkmnpq0', null],
    ['17 characters is rejected', 'abcdefghjkmnpq012', null],
    ['only dashes and spaces is rejected', '---- ---- ---- ----', null],
    ['empty string is rejected', '', null],
  ];
  for (const [name, input, expected] of cases) {
    test(name, () => {
      expect(normalizeRecoveryCode(input)).toBe(expected);
    });
  }

  test('generated codes normalize to 16 stable characters', () => {
    for (let i = 0; i < 100; i++) {
      const normalized = normalizeRecoveryCode(generateRecoveryCode());
      expect(normalized).not.toBeNull();
      expect(normalized).toMatch(/^[0-9A-HJKMNP-TV-Z]{16}$/);
      expect(normalizeRecoveryCode(normalized ?? '')).toBe(normalized);
    }
  });
});

describe('hashRecoveryCode', () => {
  test('is deterministic, 32 bytes, and differs for different inputs', () => {
    const first = hashRecoveryCode('ABCDEFGHJKMNPQ01');
    expect(hex(first)).toBe(hex(hashRecoveryCode('ABCDEFGHJKMNPQ01')));
    expect(first.length).toBe(32);
    expect(hex(hashRecoveryCode('ABCDEFGHJKMNPQ02'))).not.toBe(hex(first));
  });
});

test('runner codes use eight Crockford characters and normalize ambiguous input', () => {
  for (let index = 0; index < 100; index++) {
    const code = generateRunnerUserCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(normalizeRunnerUserCode(code)).toBe(code.replace('-', ''));
  }
  expect(normalizeRunnerUserCode('oil0-abcd')).toBe('0110ABCD');
  expect(normalizeRunnerUserCode('invalid')).toBeNull();
});
