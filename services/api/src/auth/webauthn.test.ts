import { expect, test } from 'bun:test';
import { type Config, loadConfig } from '@hector/core';
import { authenticationOptions, registrationOptions, uuidToBytes, verifyRegistration } from './webauthn';

const config: Config = loadConfig({ HECTOR_ENV: 'test', HECTOR_PUBLIC_URL: 'https://hector.test' });

const uuidVectors: [string, number[]][] = [
  [
    '00112233-4455-6677-8899-aabbccddeeff',
    [0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff],
  ],
  [
    'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    [0xf4, 0x7a, 0xc1, 0x0b, 0x58, 0xcc, 0x43, 0x72, 0xa5, 0x67, 0x0e, 0x02, 0xb2, 0xc3, 0xd4, 0x79],
  ],
];

for (const [uuid, expected] of uuidVectors) {
  test(`uuidToBytes decodes ${uuid}`, () => {
    expect(Array.from(uuidToBytes(uuid))).toEqual(expected);
  });
}

test('uuidToBytes accepts uppercase input', () => {
  expect(Array.from(uuidToBytes('F47AC10B-58CC-4372-A567-0E02B2C3D479'))).toEqual(
    Array.from(uuidToBytes('f47ac10b-58cc-4372-a567-0e02b2c3d479')),
  );
});

for (const bad of [
  '',
  'nope',
  '00112233445566778899aabbccddeeff',
  '00112233-4455-6677-8899-aabbccddee',
  'gg112233-4455-6677-8899-aabbccddeeff',
  '00112233-4455-6677-8899-aabbccddeeff00',
]) {
  test(`uuidToBytes rejects ${JSON.stringify(bad)}`, () => {
    expect(() => uuidToBytes(bad)).toThrow();
  });
}

test('registrationOptions carries the design-fixed fields', async () => {
  const userId = '00112233-4455-6677-8899-aabbccddeeff';
  const options = await registrationOptions(config, {
    userId,
    userName: 'ada@example.test',
    displayName: 'Ada',
    exclude: [{ id: 'aaa', transports: ['internal'] }],
  });
  expect(options.rp).toEqual({ name: config.rpName, id: config.rpId });
  expect(options.user.id).toBe(Buffer.from(uuidToBytes(userId)).toString('base64url'));
  expect(Buffer.from(options.user.id, 'base64url').byteLength).toBe(16);
  expect(options.user.name).toBe('ada@example.test');
  expect(options.user.displayName).toBe('Ada');
  expect(options.attestation).toBe('none');
  expect(options.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
  expect(options.pubKeyCredParams.map((param) => param.alg).sort((a, b) => a - b)).toEqual([-257, -8, -7]);
  expect(options.timeout).toBe(300000);
  expect(options.excludeCredentials).toEqual([{ id: 'aaa', type: 'public-key', transports: ['internal'] }]);
  expect(options.challenge.length).toBeGreaterThan(16);
});

test('registrationOptions without excludes yields an empty list', async () => {
  const options = await registrationOptions(config, {
    userId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    userName: 'Ada',
    displayName: 'Ada',
    exclude: [],
  });
  expect(options.excludeCredentials).toEqual([]);
});

test('authenticationOptions is discoverable with required UV', async () => {
  const options = await authenticationOptions(config);
  expect(options.rpId).toBe(config.rpId);
  expect(options.allowCredentials).toEqual([]);
  expect(options.userVerification).toBe('required');
  expect(options.timeout).toBe(300000);
  expect(options.challenge.length).toBeGreaterThan(16);
});

for (const bad of [
  null,
  undefined,
  42,
  'response-string',
  [],
  {},
  { id: 1, response: {} },
  { id: 'aaa' },
  { id: 'aaa', response: 'clientData' },
  { id: 'aaa', response: null },
  { id: 'aaa', response: {} },
  { id: 'aaa', response: { clientDataJSON: 'e30', attestationObject: 'not-base64url!' } },
  { id: 'aaa', response: { clientDataJSON: 'e30', attestationObject: 'e30' } },
]) {
  test(`verifyRegistration returns null for ${JSON.stringify(bad)}`, async () => {
    expect(await verifyRegistration(config, bad, 'challenge')).toBeNull();
  });
}
