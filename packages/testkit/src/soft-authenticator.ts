import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialDescriptorJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoBase64URL, isoCBOR, isoUint8Array } from '@simplewebauthn/server/helpers';

type CBORType = Parameters<typeof isoCBOR.encode>[0];

export interface SoftCredential {
  id: string;
  rpId: string;
  userHandle: string;
  signCount: number;
  backedUp: boolean;
}

export interface CeremonyOverrides {
  origin?: string;
  rpId?: string;
  challenge?: string;
  type?: string;
  userPresent?: boolean;
  userVerified?: boolean;
  tamperSignature?: boolean;
  signCount?: number;
  credentialId?: string;
  omitUserHandle?: boolean;
}

interface StoredCredential {
  id: string;
  rpId: string;
  userHandle: string;
  signCount: number;
  backedUp: boolean;
  privateKey: CryptoKey;
}

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_BE = 0x08;
const FLAG_BS = 0x10;
const FLAG_AT = 0x40;

function hostnameOf(origin: string): string {
  return new URL(origin).hostname;
}

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

function uint32(value: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

function uint16(value: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([(value >>> 8) & 0xff, value & 0xff]);
}

function derInteger(value: Uint8Array): Uint8Array<ArrayBuffer> {
  let start = 0;
  while (start < value.length - 1 && value[start] === 0x00) {
    start += 1;
  }
  const trimmed = value.slice(start);
  const padded = (trimmed[0] ?? 0) >= 0x80 ? isoUint8Array.concat([new Uint8Array([0x00]), trimmed]) : trimmed;
  return isoUint8Array.concat([new Uint8Array([0x02, padded.length]), padded]);
}

export function rawSignatureToDer(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const half = Math.floor(raw.length / 2);
  const body = isoUint8Array.concat([derInteger(raw.slice(0, half)), derInteger(raw.slice(half))]);
  return isoUint8Array.concat([new Uint8Array([0x30, body.length]), body]);
}

function ceremonyFlags(backedUp: boolean, overrides: CeremonyOverrides, includeAttestedData: boolean): number {
  let flags = 0;
  if (overrides.userPresent !== false) {
    flags |= FLAG_UP;
  }
  if (overrides.userVerified !== false) {
    flags |= FLAG_UV;
  }
  if (backedUp) {
    flags |= FLAG_BE | FLAG_BS;
  }
  if (includeAttestedData) {
    flags |= FLAG_AT;
  }
  return flags;
}

function clientDataJSON(overrides: CeremonyOverrides, defaultType: string, challenge: string, origin: string): string {
  return JSON.stringify({
    type: overrides.type ?? defaultType,
    challenge: overrides.challenge ?? challenge,
    origin,
    crossOrigin: false,
  });
}

function coseEs256PublicKey(x: Uint8Array, y: Uint8Array): Uint8Array<ArrayBuffer> {
  return isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, x],
      [-3, y],
    ]),
  );
}

export class SoftAuthenticator {
  #origin: string;
  #backedUp: boolean;
  #credentials: StoredCredential[] = [];

  constructor(opts: { origin: string; backedUp?: boolean }) {
    this.#origin = opts.origin;
    this.#backedUp = opts.backedUp ?? false;
  }

  credentials(): SoftCredential[] {
    return this.#credentials.map((stored) => ({
      id: stored.id,
      rpId: stored.rpId,
      userHandle: stored.userHandle,
      signCount: stored.signCount,
      backedUp: stored.backedUp,
    }));
  }

  setSignCount(credentialId: string, signCount: number): void {
    const stored = this.#credentials.find((candidate) => candidate.id === credentialId);
    if (!stored) {
      throw new Error('NotFoundError');
    }
    stored.signCount = signCount;
  }

  async register(
    options: PublicKeyCredentialCreationOptionsJSON,
    overrides: CeremonyOverrides = {},
  ): Promise<RegistrationResponseJSON> {
    if (!options.pubKeyCredParams.some((param) => param.alg === -7)) {
      throw new Error('NotSupportedError');
    }
    const origin = overrides.origin ?? this.#origin;
    const rpId = overrides.rpId ?? options.rp.id ?? hostnameOf(origin);
    const excluded = (options.excludeCredentials ?? []).some((entry) =>
      this.#credentials.some((stored) => stored.rpId === rpId && stored.id === entry.id),
    );
    if (excluded) {
      throw new Error('InvalidStateError');
    }
    const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    if (typeof jwk.x !== 'string' || typeof jwk.y !== 'string') {
      throw new Error('DataError');
    }
    const credentialId = crypto.getRandomValues(new Uint8Array(16));
    const id = isoBase64URL.fromBuffer(credentialId);
    const signCount = overrides.signCount ?? 0;
    const flags = ceremonyFlags(this.#backedUp, overrides, true);
    const authData = isoUint8Array.concat([
      await sha256(isoUint8Array.fromUTF8String(rpId)),
      new Uint8Array([flags]),
      uint32(signCount),
      new Uint8Array(16),
      uint16(credentialId.length),
      credentialId,
      coseEs256PublicKey(isoBase64URL.toBuffer(jwk.x), isoBase64URL.toBuffer(jwk.y)),
    ]);
    const clientData = isoUint8Array.fromUTF8String(
      clientDataJSON(overrides, 'webauthn.create', options.challenge, origin),
    );
    const attestationObject = isoCBOR.encode(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]) as CBORType,
    );
    this.#credentials.push({
      id,
      rpId,
      userHandle: options.user.id,
      signCount,
      backedUp: this.#backedUp,
      privateKey: keyPair.privateKey,
    });
    return {
      id,
      rawId: id,
      type: 'public-key',
      response: {
        clientDataJSON: isoBase64URL.fromBuffer(clientData),
        attestationObject: isoBase64URL.fromBuffer(attestationObject),
        transports: ['internal'],
        publicKeyAlgorithm: -7,
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }

  async authenticate(
    options: PublicKeyCredentialRequestOptionsJSON,
    overrides: CeremonyOverrides = {},
  ): Promise<AuthenticationResponseJSON> {
    const origin = overrides.origin ?? this.#origin;
    const rpId = overrides.rpId ?? options.rpId ?? hostnameOf(origin);
    const stored = this.#selectCredential(rpId, options.allowCredentials ?? [], overrides.credentialId);
    const signCount = overrides.signCount ?? stored.signCount + 1;
    stored.signCount = signCount;
    const flags = ceremonyFlags(stored.backedUp, overrides, false);
    const authData = isoUint8Array.concat([
      await sha256(isoUint8Array.fromUTF8String(rpId)),
      new Uint8Array([flags]),
      uint32(signCount),
    ]);
    const clientData = isoUint8Array.fromUTF8String(
      clientDataJSON(overrides, 'webauthn.get', options.challenge, origin),
    );
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      stored.privateKey,
      isoUint8Array.concat([authData, await sha256(clientData)]),
    );
    const derSignature = rawSignatureToDer(new Uint8Array(signature));
    if (overrides.tamperSignature) {
      derSignature[derSignature.length - 1] = (derSignature[derSignature.length - 1] ?? 0) ^ 0xff;
    }
    const response: AuthenticationResponseJSON = {
      id: stored.id,
      rawId: stored.id,
      type: 'public-key',
      response: {
        clientDataJSON: isoBase64URL.fromBuffer(clientData),
        authenticatorData: isoBase64URL.fromBuffer(authData),
        signature: isoBase64URL.fromBuffer(derSignature),
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
    if (!overrides.omitUserHandle) {
      response.response.userHandle = stored.userHandle;
    }
    return response;
  }

  #selectCredential(
    rpId: string,
    allowCredentials: PublicKeyCredentialDescriptorJSON[],
    credentialId: string | undefined,
  ): StoredCredential {
    if (credentialId !== undefined) {
      const forced = this.#credentials.find((stored) => stored.id === credentialId);
      if (!forced) {
        throw new Error('NotAllowedError');
      }
      return forced;
    }
    if (allowCredentials.length > 0) {
      const allowed = new Set(allowCredentials.map((entry) => entry.id));
      const match = this.#credentials.filter((stored) => allowed.has(stored.id)).at(-1);
      if (!match) {
        throw new Error('NotAllowedError');
      }
      return match;
    }
    const match = this.#credentials.filter((stored) => stored.rpId === rpId).at(-1);
    if (!match) {
      throw new Error('NotAllowedError');
    }
    return match;
  }
}
