import type { Config } from '@hector/core';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

const canonicalUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const supportedAlgorithmIds = [-7, -8, -257];
const ceremonyTimeoutMs = 300_000;

export function uuidToBytes(uuid: string): Uint8Array {
  if (!canonicalUuid.test(uuid)) {
    throw new Error('value is not a canonical UUID');
  }
  const hex = uuid.replaceAll('-', '');
  const bytes = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

export async function registrationOptions(
  config: Config,
  input: {
    userId: string;
    userName: string;
    displayName: string;
    exclude: { id: string; transports: string[] }[];
  },
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  return generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpId,
    userName: input.userName,
    userDisplayName: input.displayName,
    userID: new Uint8Array(uuidToBytes(input.userId)),
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    supportedAlgorithmIDs: [...supportedAlgorithmIds],
    excludeCredentials: input.exclude.map((entry) => ({ id: entry.id, transports: entry.transports })),
    timeout: ceremonyTimeoutMs,
  });
}

export async function authenticationOptions(config: Config): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({
    rpID: config.rpId,
    allowCredentials: [],
    userVerification: 'required',
    timeout: ceremonyTimeoutMs,
  });
}

export interface VerifiedPasskey {
  credentialId: string;
  publicKey: Uint8Array;
  signCount: number;
  transports: string[];
  aaguid: string;
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
}

function isCeremonyResponse(value: unknown): value is { id: string; response: object } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.id === 'string' && typeof record.response === 'object' && record.response !== null;
}

export async function verifyRegistration(
  config: Config,
  response: unknown,
  expectedChallenge: string,
): Promise<VerifiedPasskey | null> {
  if (!isCeremonyResponse(response)) {
    return null;
  }
  try {
    const result = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: config.publicOrigin,
      expectedRPID: config.rpId,
      requireUserVerification: true,
    });
    if (result.verified !== true) {
      return null;
    }
    const info = result.registrationInfo;
    return {
      credentialId: info.credential.id,
      publicKey: info.credential.publicKey,
      signCount: info.credential.counter,
      transports: info.credential.transports ?? [],
      aaguid: info.aaguid,
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp,
    };
  } catch {
    return null;
  }
}

export type AuthenticationCheck =
  | { ok: true; newCounter: number }
  | { ok: false; reason: 'counter_regression' | 'invalid' };

export async function verifyAuthentication(
  config: Config,
  response: unknown,
  expectedChallenge: string,
  credential: { id: string; publicKey: Uint8Array; counter: number; transports: string[] },
): Promise<AuthenticationCheck> {
  if (!isCeremonyResponse(response)) {
    return { ok: false, reason: 'invalid' };
  }
  try {
    const result = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge,
      expectedOrigin: config.publicOrigin,
      expectedRPID: config.rpId,
      requireUserVerification: true,
      credential: {
        id: credential.id,
        publicKey: new Uint8Array(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports,
      },
    });
    if (result.verified !== true) {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, newCounter: result.authenticationInfo.newCounter };
  } catch (err) {
    if (err instanceof Error && /counter/i.test(err.message)) {
      return { ok: false, reason: 'counter_regression' };
    }
    return { ok: false, reason: 'invalid' };
  }
}
