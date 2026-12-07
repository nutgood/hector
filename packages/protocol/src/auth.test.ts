import { expect, test } from 'bun:test';
import {
  InviteOptionsRequest,
  InviteOptionsResponse,
  InviteVerifyRequest,
  InviteVerifyResponse,
  LoginOptionsRequest,
  LoginOptionsResponse,
  LoginVerifyRequest,
  LoginVerifyResponse,
  RecoveryOptionsRequest,
  RecoveryOptionsResponse,
  RecoveryVerifyRequest,
  RecoveryVerifyResponse,
  RefreshRequest,
  RefreshResponse,
} from './auth';
import {
  deviceInput,
  inviteToken,
  notAUuid,
  recoveryCode,
  recoveryCodes,
  refreshToken,
  sessionInfo,
  user,
  uuidA,
  webauthnJson,
  webauthnOptions,
} from './fixtures';

type Schema = { safeParse: (data: unknown) => { success: boolean } };

function rejects(label: string, schema: Schema, cases: [string, unknown][]): void {
  for (const [caseName, input] of cases) {
    test(`${label} rejects ${caseName}`, () => {
      expect(schema.safeParse(input).success).toBe(false);
    });
  }
}

function accepts(label: string, schema: { parse: (data: unknown) => unknown }, input: unknown, output?: unknown): void {
  test(`${label} accepts ${JSON.stringify(Object.keys(input as object))}`, () => {
    expect(schema.parse(input)).toEqual(output ?? input);
  });
}

function omit(obj: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...obj };
  delete copy[key];
  return copy;
}

function badTokenCases(prefix: string, wrongPrefix: string, wrap: (token: string) => unknown): [string, unknown][] {
  return [
    ['wrong token prefix', wrap(`${wrongPrefix}${'x'.repeat(43)}`)],
    ['42-char token body', wrap(`${prefix}${'x'.repeat(42)}`)],
    ['44-char token body', wrap(`${prefix}${'x'.repeat(44)}`)],
    ['token with disallowed char', wrap(`${prefix}${'x'.repeat(42)}!`)],
  ];
}

const baseInviteVerify = {
  challengeId: uuidA,
  token: inviteToken,
  response: webauthnJson,
  device: deviceInput,
};

accepts('InviteOptionsRequest', InviteOptionsRequest, { token: inviteToken });
rejects('InviteOptionsRequest', InviteOptionsRequest, [
  ['missing token', {}],
  ...badTokenCases('hci_', 'hx_', (t) => ({ token: t })),
  ['unknown key', { token: inviteToken, isAdmin: true }],
]);

test('InviteOptionsResponse round-trips', () => {
  const value = { challengeId: uuidA, options: webauthnOptions, invite: { name: 'Aunt Bea', role: 'member' } };
  const parsed: unknown = InviteOptionsResponse.parse(value);
  expect(parsed).toEqual(value);
});

accepts('InviteVerifyRequest', InviteVerifyRequest, baseInviteVerify);
rejects('InviteVerifyRequest', InviteVerifyRequest, [
  ['missing challengeId', omit(baseInviteVerify, 'challengeId')],
  ['missing token', omit(baseInviteVerify, 'token')],
  ['missing response', omit(baseInviteVerify, 'response')],
  ['missing device', omit(baseInviteVerify, 'device')],
  ['non-uuid challengeId', { ...baseInviteVerify, challengeId: notAUuid }],
  ...badTokenCases('hci_', 'hx_', (t) => ({ ...baseInviteVerify, token: t })),
  ['device with unknown client', { ...baseInviteVerify, device: { name: 'Phone', client: 'tablet' } }],
  ['device with unknown key', { ...baseInviteVerify, device: { ...deviceInput, os: 'iOS' } }],
  ['unknown key', { ...baseInviteVerify, isAdmin: true }],
]);

test('InviteVerifyResponse round-trips', () => {
  const value = { user, recoveryCodes, session: sessionInfo };
  expect(InviteVerifyResponse.parse(value)).toEqual(value);
});

rejects('InviteVerifyResponse', InviteVerifyResponse, [
  ['9 recovery codes', { user, recoveryCodes: recoveryCodes.slice(0, 9), session: sessionInfo }],
  ['11 recovery codes', { user, recoveryCodes: [...recoveryCodes, 'LLLL-LLLL-LLLL-LLM1'], session: sessionInfo }],
]);

accepts('LoginOptionsRequest', LoginOptionsRequest, {});
rejects('LoginOptionsRequest', LoginOptionsRequest, [['any key', { email: 'ada@example.test' }]]);

test('LoginOptionsResponse round-trips', () => {
  const value = { challengeId: uuidA, options: webauthnOptions };
  expect(LoginOptionsResponse.parse(value)).toEqual(value);
});

const baseLoginVerify = { challengeId: uuidA, response: webauthnJson, device: deviceInput };

accepts('LoginVerifyRequest', LoginVerifyRequest, baseLoginVerify);
rejects('LoginVerifyRequest', LoginVerifyRequest, [
  ['missing challengeId', omit(baseLoginVerify, 'challengeId')],
  ['missing response', omit(baseLoginVerify, 'response')],
  ['missing device', omit(baseLoginVerify, 'device')],
  ['non-uuid challengeId', { ...baseLoginVerify, challengeId: notAUuid }],
  ['device with empty name', { ...baseLoginVerify, device: { name: '   ', client: 'web' } }],
  ['unknown key', { ...baseLoginVerify, token: inviteToken }],
]);

test('LoginVerifyResponse round-trips', () => {
  const value = { user, session: sessionInfo };
  expect(LoginVerifyResponse.parse(value)).toEqual(value);
});

accepts('RecoveryOptionsRequest', RecoveryOptionsRequest, { code: recoveryCode });
rejects('RecoveryOptionsRequest', RecoveryOptionsRequest, [
  ['missing code', {}],
  ['15-char code', { code: 'x'.repeat(15) }],
  ['41-char code', { code: 'x'.repeat(41) }],
  ['unknown key', { code: recoveryCode, challengeId: uuidA }],
]);

test('RecoveryOptionsResponse round-trips', () => {
  const value = { challengeId: uuidA, options: webauthnOptions };
  expect(RecoveryOptionsResponse.parse(value)).toEqual(value);
});

const baseRecoveryVerify = {
  challengeId: uuidA,
  code: recoveryCode,
  response: webauthnJson,
  device: deviceInput,
};

accepts('RecoveryVerifyRequest', RecoveryVerifyRequest, baseRecoveryVerify);
rejects('RecoveryVerifyRequest', RecoveryVerifyRequest, [
  ['missing challengeId', omit(baseRecoveryVerify, 'challengeId')],
  ['missing code', omit(baseRecoveryVerify, 'code')],
  ['missing response', omit(baseRecoveryVerify, 'response')],
  ['missing device', omit(baseRecoveryVerify, 'device')],
  ['non-uuid challengeId', { ...baseRecoveryVerify, challengeId: notAUuid }],
  ['15-char code', { ...baseRecoveryVerify, code: 'x'.repeat(15) }],
  ['41-char code', { ...baseRecoveryVerify, code: 'x'.repeat(41) }],
  ['unknown key', { ...baseRecoveryVerify, token: inviteToken }],
]);

test('RecoveryVerifyResponse round-trips', () => {
  const value = { user, session: sessionInfo, remainingRecoveryCodes: 3 };
  expect(RecoveryVerifyResponse.parse(value)).toEqual(value);
});

rejects('RecoveryVerifyResponse', RecoveryVerifyResponse, [
  ['fractional remaining', { user, session: sessionInfo, remainingRecoveryCodes: 1.5 }],
  ['negative remaining', { user, session: sessionInfo, remainingRecoveryCodes: -1 }],
]);

accepts('RefreshRequest', RefreshRequest, {});
accepts('RefreshRequest', RefreshRequest, { refreshToken });
rejects('RefreshRequest', RefreshRequest, [
  ...badTokenCases('hct_r_', 'hct_a_', (t) => ({ refreshToken: t })),
  ['unknown key', { refreshToken, challengeId: uuidA }],
]);

test('RefreshResponse round-trips', () => {
  const value = { session: sessionInfo };
  expect(RefreshResponse.parse(value)).toEqual(value);
});
