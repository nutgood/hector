import { describe, expect, test } from 'bun:test';
import type { RegistrationResponseJSON, WebAuthnCredential } from '@simplewebauthn/server';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL, isoUint8Array } from '@simplewebauthn/server/helpers';
import type { CeremonyOverrides } from './soft-authenticator';
import { rawSignatureToDer, SoftAuthenticator } from './soft-authenticator';

const ORIGIN = 'https://hector.test';
const RP_ID = 'hector.test';
const SUPPORTED_ALGS = [-7, -8, -257];
const WRONG_CHALLENGE = 'aGVsbG8';

type VerificationOutcome = 'throws' | 'unverified';

function registrationOptions(excludeCredentials?: { id: string }[]) {
  return generateRegistrationOptions({
    rpName: 'Hector Test',
    rpID: RP_ID,
    userName: 'ada@hector.test',
    userDisplayName: 'Ada',
    attestationType: 'none',
    excludeCredentials,
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    supportedAlgorithmIDs: SUPPORTED_ALGS,
  });
}

function authenticationOptions(allowCredentials?: { id: string }[]) {
  return generateAuthenticationOptions({
    rpID: RP_ID,
    allowCredentials,
    userVerification: 'required',
  });
}

function verifyRegistration(response: RegistrationResponseJSON, expectedChallenge: string) {
  return verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: ORIGIN,
    expectedRPID: RP_ID,
    requireUserVerification: true,
    supportedAlgorithmIDs: SUPPORTED_ALGS,
  });
}

function verifyAuthentication(
  credential: WebAuthnCredential,
  expectedChallenge: string,
  response: Parameters<typeof verifyAuthenticationResponse>[0]['response'],
) {
  return verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: ORIGIN,
    expectedRPID: RP_ID,
    credential,
    requireUserVerification: true,
  });
}

async function registerVerified(soft: SoftAuthenticator) {
  const options = await registrationOptions();
  const response = await soft.register(options);
  const result = await verifyRegistration(response, options.challenge);
  expect(result.verified).toBe(true);
  if (!result.registrationInfo) {
    throw new Error('expected a verified registration');
  }
  return { options, response, credential: result.registrationInfo.credential };
}

async function failureOutcome(promise: Promise<{ verified: boolean }>): Promise<VerificationOutcome | 'verified'> {
  try {
    return (await promise).verified ? 'verified' : 'unverified';
  } catch {
    return 'throws';
  }
}

describe('SoftAuthenticator registration', () => {
  const backedUpCases: Record<string, boolean> = {
    'single-device credential': false,
    'backed-up credential': true,
  };
  for (const [name, backedUp] of Object.entries(backedUpCases)) {
    test(`round trip verifies a ${name}`, async () => {
      const soft = new SoftAuthenticator({ origin: ORIGIN, backedUp });
      const options = await registrationOptions();
      const response = await soft.register(options);
      const result = await verifyRegistration(response, options.challenge);
      expect(result.verified).toBe(true);
      expect(result.registrationInfo?.credential.id).toBe(response.id);
      expect(result.registrationInfo?.credentialDeviceType).toBe(backedUp ? 'multiDevice' : 'singleDevice');
      expect(result.registrationInfo?.credentialBackedUp).toBe(backedUp);
      expect(soft.credentials().at(0)?.id).toBe(response.id);
    });
  }

  test('stores the overridden signCount', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const response = await soft.register(await registrationOptions(), { signCount: 7 });
    expect(soft.credentials().at(0)?.signCount).toBe(7);
    expect(response.response.publicKeyAlgorithm).toBe(-7);
  });

  test('credentials are copies without key material', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const options = await registrationOptions();
    const response = await soft.register(options);
    const listed = soft.credentials();
    expect(listed).toEqual([
      { id: response.id, rpId: RP_ID, userHandle: options.user.id, signCount: 0, backedUp: false },
    ]);
    const copy = listed.at(0);
    if (copy) {
      copy.signCount = 99;
    }
    expect(soft.credentials().at(0)?.signCount).toBe(0);
  });

  test('rejects public key credential params without ES256', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const options = await registrationOptions();
    await expect(
      soft.register({ ...options, pubKeyCredParams: [{ alg: -257, type: 'public-key' }] }),
    ).rejects.toThrowError('NotSupportedError');
  });

  test('rejects excludeCredentials that match a stored credential', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const first = await soft.register(await registrationOptions());
    const options = await registrationOptions([{ id: first.id }]);
    await expect(soft.register(options)).rejects.toThrowError('InvalidStateError');
  });

  const registrationNegatives: Record<string, { overrides: CeremonyOverrides; outcome: VerificationOutcome }> = {
    'wrong origin': { overrides: { origin: 'https://evil.test' }, outcome: 'throws' },
    'wrong rpId': { overrides: { rpId: 'evil.test' }, outcome: 'throws' },
    'wrong challenge': { overrides: { challenge: WRONG_CHALLENGE }, outcome: 'throws' },
    'wrong client data type': { overrides: { type: 'webauthn.get' }, outcome: 'throws' },
    'user verified flag unset': { overrides: { userVerified: false }, outcome: 'throws' },
    'user present flag unset': { overrides: { userPresent: false }, outcome: 'throws' },
  };
  for (const [name, testCase] of Object.entries(registrationNegatives)) {
    test(`registration with ${name} fails verification`, async () => {
      const soft = new SoftAuthenticator({ origin: ORIGIN });
      const options = await registrationOptions();
      const response = await soft.register(options, testCase.overrides);
      const outcome = await failureOutcome(verifyRegistration(response, options.challenge));
      expect(outcome).toBe(testCase.outcome);
    });
  }
});

describe('SoftAuthenticator authentication', () => {
  test('round trip with empty allowCredentials increments the counter', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const { options, credential } = await registerVerified(soft);
    const authOptions = await authenticationOptions([]);
    const first = await soft.authenticate(authOptions);
    expect(first.response.userHandle).toBe(options.user.id);
    const firstResult = await verifyAuthentication(credential, authOptions.challenge, first);
    expect(firstResult.verified).toBe(true);
    expect(firstResult.authenticationInfo.newCounter).toBe(1);
    credential.counter = firstResult.authenticationInfo.newCounter;
    const second = await soft.authenticate(authOptions);
    const secondResult = await verifyAuthentication(credential, authOptions.challenge, second);
    expect(secondResult.verified).toBe(true);
    expect(secondResult.authenticationInfo.newCounter).toBe(2);
  });

  test('omitUserHandle drops the user handle', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const { credential } = await registerVerified(soft);
    const authOptions = await authenticationOptions([]);
    const response = await soft.authenticate(authOptions, { omitUserHandle: true });
    expect(response.response.userHandle).toBeUndefined();
    const result = await verifyAuthentication(credential, authOptions.challenge, response);
    expect(result.verified).toBe(true);
  });

  test('setSignCount continues from that count and overrides are verbatim', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const { response, credential } = await registerVerified(soft);
    soft.setSignCount(response.id, 40);
    const authOptions = await authenticationOptions([]);
    const first = await soft.authenticate(authOptions);
    const firstResult = await verifyAuthentication(credential, authOptions.challenge, first);
    expect(firstResult.authenticationInfo.newCounter).toBe(41);
    credential.counter = firstResult.authenticationInfo.newCounter;
    const second = await soft.authenticate(authOptions, { signCount: 999 });
    const secondResult = await verifyAuthentication(credential, authOptions.challenge, second);
    expect(secondResult.authenticationInfo.newCounter).toBe(999);
    expect(soft.credentials().at(0)?.signCount).toBe(999);
  });

  test('rejects unknown ids in setSignCount and credentialId', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const { response } = await registerVerified(soft);
    expect(() => soft.setSignCount('missing', 5)).toThrowError('NotFoundError');
    const authOptions = await authenticationOptions([]);
    await expect(soft.authenticate(authOptions, { credentialId: `${response.id}x` })).rejects.toThrowError(
      'NotAllowedError',
    );
  });

  test('rejects authentication with no stored credential', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const authOptions = await authenticationOptions([]);
    await expect(soft.authenticate(authOptions)).rejects.toThrowError('NotAllowedError');
  });

  test('a signature from a second credential does not verify against the first', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    const { response, credential } = await registerVerified(soft);
    const second = await soft.register(await registrationOptions());
    const authOptions = await authenticationOptions();
    const authResponse = await soft.authenticate(authOptions, { credentialId: second.id });
    expect(authResponse.id).toBe(second.id);
    expect(authResponse.id).not.toBe(response.id);
    const outcome = await failureOutcome(verifyAuthentication(credential, authOptions.challenge, authResponse));
    expect(outcome).toBe('unverified');
  });

  const authenticationNegatives: Record<string, { overrides: CeremonyOverrides; outcome: VerificationOutcome }> = {
    'wrong origin': { overrides: { origin: 'https://evil.test' }, outcome: 'throws' },
    'wrong rpId': { overrides: { rpId: 'evil.test' }, outcome: 'throws' },
    'wrong challenge': { overrides: { challenge: WRONG_CHALLENGE }, outcome: 'throws' },
    'wrong client data type': { overrides: { type: 'webauthn.create' }, outcome: 'throws' },
    'user verified flag unset': { overrides: { userVerified: false }, outcome: 'throws' },
    'tampered signature': { overrides: { tamperSignature: true }, outcome: 'unverified' },
  };
  for (const [name, testCase] of Object.entries(authenticationNegatives)) {
    test(`authentication with ${name} fails verification`, async () => {
      const soft = new SoftAuthenticator({ origin: ORIGIN });
      const { response, credential } = await registerVerified(soft);
      const authOptions = await authenticationOptions([{ id: response.id }]);
      const authResponse = await soft.authenticate(authOptions, testCase.overrides);
      const outcome = await failureOutcome(verifyAuthentication(credential, authOptions.challenge, authResponse));
      expect(outcome).toBe(testCase.outcome);
    });
  }
});

function byte32(first: number, last: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(32);
  out[0] = first;
  out[31] = last;
  return out;
}

function rawSignature(r: Uint8Array, s: Uint8Array): Uint8Array<ArrayBuffer> {
  const raw = new Uint8Array(64);
  raw.set(r);
  raw.set(s, 32);
  return raw;
}

describe('rawSignatureToDer', () => {
  const vectors: Record<string, { raw: Uint8Array; expected: string }> = {
    'strips leading zeros from r and s': {
      raw: rawSignature(byte32(0x00, 0x01), byte32(0x00, 0x02)),
      expected: '3006020101020102',
    },
    'prefixes high-bit r and keeps a full-length s': {
      raw: rawSignature(new Uint8Array(32).fill(0xff), byte32(0x01, 0x00)),
      expected: `3045022100${'ff'.repeat(32)}022001${'00'.repeat(31)}`,
    },
    'strips a leading zero byte then pads a high bit': {
      raw: rawSignature(byte32(0x80, 0x00), byte32(0x00, 0x7f)),
      expected: `302602210080${'00'.repeat(31)}02017f`,
    },
  };
  for (const [name, vector] of Object.entries(vectors)) {
    test(name, () => {
      expect(isoUint8Array.toHex(rawSignatureToDer(vector.raw))).toBe(vector.expected);
    });
  }

  test('a real ceremony signature has valid sequence and integer tags', async () => {
    const soft = new SoftAuthenticator({ origin: ORIGIN });
    await registerVerified(soft);
    const authOptions = await authenticationOptions([]);
    const authResponse = await soft.authenticate(authOptions);
    const signature = isoBase64URL.toBuffer(authResponse.response.signature);
    expect(signature[0]).toBe(0x30);
    expect(signature[1]).toBe(signature.length - 2);
    expect(signature[2]).toBe(0x02);
    const rLength = signature[3] ?? 0;
    const sTag = 4 + rLength;
    expect(signature[sTag]).toBe(0x02);
    expect(sTag + 2 + (signature[sTag + 1] ?? 0)).toBe(signature.length);
  });
});
