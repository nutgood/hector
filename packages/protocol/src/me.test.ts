import { expect, test } from 'bun:test';
import {
  auditEvent,
  device,
  notAUuid,
  passkey,
  recoveryCodes,
  user,
  uuidA,
  uuidC,
  webauthnJson,
  webauthnOptions,
} from './fixtures';
import {
  AddPasskeyOptionsRequest,
  AddPasskeyOptionsResponse,
  AddPasskeyVerifyRequest,
  AuditPage,
  AuditQuery,
  DeviceList,
  IdParam,
  MeResponse,
  PasskeyList,
  PasskeyResponse,
  RecoveryCodesResponse,
  RenamePasskeyRequest,
  UpdateMeRequest,
} from './me';

type Schema = { safeParse: (data: unknown) => { success: boolean } };

function rejects(label: string, schema: Schema, cases: [string, unknown][]): void {
  for (const [caseName, input] of cases) {
    test(`${label} rejects ${caseName}`, () => {
      expect(schema.safeParse(input).success).toBe(false);
    });
  }
}

const longName = 'a'.repeat(81);

test('MeResponse round-trips', () => {
  expect(MeResponse.parse({ user })).toEqual({ user });
});

test('UpdateMeRequest trims the display name', () => {
  expect(UpdateMeRequest.parse({ displayName: '  Ada Lovelace  ' })).toEqual({ displayName: 'Ada Lovelace' });
  expect(UpdateMeRequest.parse({ displayName: 'a'.repeat(80) })).toEqual({ displayName: 'a'.repeat(80) });
});

rejects('UpdateMeRequest', UpdateMeRequest, [
  ['missing displayName', {}],
  ['displayName empty after trim', { displayName: '   ' }],
  ['81-char displayName', { displayName: longName }],
  ['unknown key', { displayName: 'Ada', role: 'admin' }],
]);

test('DeviceList round-trips', () => {
  expect(DeviceList.parse({ items: [device] })).toEqual({ items: [device] });
});

rejects('DeviceList', DeviceList, [['device with non-uuid id', { items: [{ ...device, id: notAUuid }] }]]);

test('PasskeyList round-trips', () => {
  expect(PasskeyList.parse({ items: [passkey] })).toEqual({ items: [passkey] });
});

rejects('PasskeyList', PasskeyList, [['missing items', {}]]);

function acceptsEmpty(label: string, schema: Schema): void {
  test(`${label} accepts the empty object`, () => {
    expect(schema.safeParse({}).success).toBe(true);
  });
}

acceptsEmpty('AddPasskeyOptionsRequest', AddPasskeyOptionsRequest);

rejects('AddPasskeyOptionsRequest', AddPasskeyOptionsRequest, [['any key', { name: 'Key 1' }]]);

test('AddPasskeyOptionsResponse round-trips', () => {
  const value = { challengeId: uuidA, options: webauthnOptions };
  expect(AddPasskeyOptionsResponse.parse(value)).toEqual(value);
});

const baseAddPasskeyVerify = { challengeId: uuidC, response: webauthnJson };

test('AddPasskeyVerifyRequest accepts without a name and trims one given', () => {
  expect(AddPasskeyVerifyRequest.parse(baseAddPasskeyVerify)).toEqual(baseAddPasskeyVerify);
  expect(AddPasskeyVerifyRequest.parse({ ...baseAddPasskeyVerify, name: '  Work key  ' })).toEqual({
    ...baseAddPasskeyVerify,
    name: 'Work key',
  });
});

rejects('AddPasskeyVerifyRequest', AddPasskeyVerifyRequest, [
  ['missing challengeId', { response: webauthnJson }],
  ['missing response', { challengeId: uuidC }],
  ['non-uuid challengeId', { ...baseAddPasskeyVerify, challengeId: notAUuid }],
  ['name empty after trim', { ...baseAddPasskeyVerify, name: '   ' }],
  ['81-char name', { ...baseAddPasskeyVerify, name: longName }],
  ['unknown key', { ...baseAddPasskeyVerify, deviceType: 'multiDevice' }],
]);

test('PasskeyResponse round-trips', () => {
  expect(PasskeyResponse.parse({ passkey })).toEqual({ passkey });
});

test('RenamePasskeyRequest trims the name', () => {
  expect(RenamePasskeyRequest.parse({ name: '  Kitchen key  ' })).toEqual({ name: 'Kitchen key' });
});

rejects('RenamePasskeyRequest', RenamePasskeyRequest, [
  ['missing name', {}],
  ['name empty after trim', { name: '   ' }],
  ['81-char name', { name: longName }],
  ['unknown key', { name: 'Kitchen key', id: uuidA }],
]);

test('RecoveryCodesResponse round-trips with exactly 10 codes', () => {
  expect(RecoveryCodesResponse.parse({ recoveryCodes })).toEqual({ recoveryCodes });
});

rejects('RecoveryCodesResponse', RecoveryCodesResponse, [
  ['9 codes', { recoveryCodes: recoveryCodes.slice(0, 9) }],
  ['11 codes', { recoveryCodes: [...recoveryCodes, 'LLLL-LLLL-LLLL-LLM1'] }],
]);

const auditQueryValid: [string, unknown, unknown][] = [
  ['defaults the limit', {}, { limit: 50 }],
  ['coerces a string limit', { limit: '7' }, { limit: 7 }],
  ['keeps given cursor and limit', { cursor: 'eyJhdCI6MX0', limit: 100 }, { cursor: 'eyJhdCI6MX0', limit: 100 }],
  ['200-char cursor', { cursor: 'c'.repeat(200) }, { cursor: 'c'.repeat(200), limit: 50 }],
];
for (const [caseName, input, output] of auditQueryValid) {
  test(`AuditQuery accepts ${caseName}`, () => {
    const parsed: unknown = AuditQuery.parse(input);
    expect(parsed).toEqual(output);
  });
}

rejects('AuditQuery', AuditQuery, [
  ['limit 0', { limit: 0 }],
  ['limit 101', { limit: 101 }],
  ['string limit 0', { limit: '0' }],
  ['non-numeric limit', { limit: 'abc' }],
  ['fractional limit', { limit: 2.5 }],
  ['empty cursor', { cursor: '' }],
  ['201-char cursor', { cursor: 'c'.repeat(201) }],
  ['unknown key', { page: 2 }],
]);

test('AuditPage round-trips', () => {
  expect(AuditPage.parse({ items: [auditEvent], nextCursor: null })).toEqual({ items: [auditEvent], nextCursor: null });
  expect(AuditPage.parse({ items: [], nextCursor: 'eyJhdCI6MX0' })).toEqual({ items: [], nextCursor: 'eyJhdCI6MX0' });
});

rejects('AuditPage', AuditPage, [['missing nextCursor', { items: [auditEvent] }]]);

test('IdParam accepts a uuid', () => {
  expect(IdParam.parse({ id: uuidA })).toEqual({ id: uuidA });
});

rejects('IdParam', IdParam, [
  ['missing id', {}],
  ['non-uuid id', { id: notAUuid }],
  ['unknown key', { id: uuidA, extra: 1 }],
]);
