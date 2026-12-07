import { expect, test } from 'bun:test';
import {
  AuditEvent,
  ClientKind,
  Device,
  DeviceInput,
  ErrorBody,
  Invite,
  InviteToken,
  list,
  Passkey,
  page,
  RecoveryCode,
  RefreshToken,
  Role,
  SessionInfo,
  Timestamp,
  User,
  UserStatus,
} from './common';
import {
  at,
  auditEvent,
  auditEventNulls,
  device,
  invite,
  notAUuid,
  offsetTime,
  passkey,
  sessionInfo,
  tokenBody,
  user,
  uuidA,
  uuidB,
} from './fixtures';

function rejects(
  label: string,
  schema: { safeParse: (data: unknown) => { success: boolean } },
  cases: [string, unknown][],
): void {
  for (const [caseName, input] of cases) {
    test(`${label} rejects ${caseName}`, () => {
      expect(schema.safeParse(input).success).toBe(false);
    });
  }
}

const longName = 'a'.repeat(81);
const maxName = 'a'.repeat(80);

const deviceInputValid: [string, unknown, unknown][] = [
  ['minimal input', { name: 'x', client: 'web' }, { name: 'x', client: 'web' }],
  ['trims the name', { name: '  Living Room\t', client: 'native' }, { name: 'Living Room', client: 'native' }],
  ['80-char name', { name: maxName, client: 'cli' }, { name: maxName, client: 'cli' }],
];
for (const [name, input, output] of deviceInputValid) {
  test(`DeviceInput accepts ${name}`, () => {
    const parsed: unknown = DeviceInput.parse(input);
    expect(parsed).toEqual(output);
  });
}

rejects('DeviceInput', DeviceInput, [
  ['missing name', { client: 'web' }],
  ['missing client', { name: 'phone' }],
  ['name empty after trim', { name: '   ', client: 'web' }],
  ['81-char name', { name: longName, client: 'web' }],
  ['unknown client', { name: 'phone', client: 'desktop' }],
  ['unknown key', { name: 'phone', client: 'web', isAdmin: true }],
]);

rejects('InviteToken', InviteToken, [
  ['wrong prefix', `hx_${tokenBody}`],
  ['refresh prefix', `hct_r_${tokenBody}`],
  ['42 body chars', `hci_${'x'.repeat(42)}`],
  ['44 body chars', `hci_${'x'.repeat(44)}`],
  ['disallowed character', `hci_${'x'.repeat(42)}!`],
]);
test('InviteToken accepts hci_ plus 43 base64url chars', () => {
  expect(InviteToken.parse(`hci_${tokenBody}`)).toBe(`hci_${tokenBody}`);
});

rejects('RefreshToken', RefreshToken, [
  ['wrong prefix', `hct_a_${tokenBody}`],
  ['invite prefix', `hci_${tokenBody}`],
  ['42 body chars', `hct_r_${'x'.repeat(42)}`],
  ['44 body chars', `hct_r_${'x'.repeat(44)}`],
  ['disallowed character', `hct_r_${'x'.repeat(42)}=`],
]);
test('RefreshToken accepts hct_r_ plus 43 base64url chars', () => {
  expect(RefreshToken.parse(`hct_r_${tokenBody}`)).toBe(`hct_r_${tokenBody}`);
});

rejects('RecoveryCode', RecoveryCode, [
  ['15 chars', 'x'.repeat(15)],
  ['41 chars', 'x'.repeat(41)],
  ['empty', ''],
]);
test('RecoveryCode accepts 16 to 40 chars', () => {
  expect(RecoveryCode.parse('x'.repeat(16))).toBe('x'.repeat(16));
  expect(RecoveryCode.parse('PX3T-8QKM-9WRV-2JNF')).toBe('PX3T-8QKM-9WRV-2JNF');
  expect(RecoveryCode.parse('x'.repeat(40))).toBe('x'.repeat(40));
});

test('Timestamp accepts UTC Z strings and rejects offsets', () => {
  expect(Timestamp.parse('2026-12-07T10:00:00Z')).toBe('2026-12-07T10:00:00Z');
  expect(Timestamp.safeParse(offsetTime).success).toBe(false);
  expect(Timestamp.safeParse('2026-12-07').success).toBe(false);
  expect(Timestamp.safeParse('yesterday').success).toBe(false);
});

const enumValid: [string, { parse: (data: unknown) => unknown }, unknown[]][] = [
  ['Role', Role, ['admin', 'member']],
  ['UserStatus', UserStatus, ['active', 'disabled']],
  ['ClientKind', ClientKind, ['web', 'native', 'cli']],
];
for (const [name, schema, values] of enumValid) {
  test(`${name} accepts all members`, () => {
    for (const value of values) expect(schema.parse(value)).toBe(value);
  });
}

rejects('Role', Role, [
  ['owner', 'owner'],
  ['empty', ''],
]);
rejects('UserStatus', UserStatus, [['banned', 'banned']]);
rejects('ClientKind', ClientKind, [['desktop', 'desktop']]);

const entityRoundTrip: [string, { parse: (data: unknown) => unknown }, unknown][] = [
  ['User', User, user],
  ['SessionInfo', SessionInfo, sessionInfo],
  ['Device', Device, device],
  ['Passkey', Passkey, passkey],
  ['Invite', Invite, invite],
  ['AuditEvent', AuditEvent, auditEvent],
  ['AuditEvent with null fields', AuditEvent, auditEventNulls],
];
for (const [name, schema, value] of entityRoundTrip) {
  test(`${name} round-trips`, () => {
    expect(schema.parse(structuredClone(value))).toEqual(value);
  });
}

test('SessionInfo accepts web sessions without tokens', () => {
  const web = { deviceId: uuidB, accessExpiresAt: at, refreshExpiresAt: at };
  expect(SessionInfo.parse(web)).toEqual(web);
});

test('Device accepts a revoked variant', () => {
  const revoked = { ...device, revokedAt: at, revokedReason: 'logout', current: false };
  expect(Device.parse(revoked)).toEqual(revoked);
});

test('Passkey accepts a used single-device passkey', () => {
  const used = { ...passkey, deviceType: 'singleDevice' as const, backedUp: false, transports: [], lastUsedAt: at };
  expect(Passkey.parse(used)).toEqual(used);
});

rejects('User', User, [
  ['non-uuid id', { ...user, id: notAUuid }],
  ['non-email email', { ...user, email: 'ada at example' }],
  ['unknown role', { ...user, role: 'owner' }],
  ['unknown status', { ...user, status: 'banned' }],
  ['offset createdAt', { ...user, createdAt: offsetTime }],
  ['empty displayName', { ...user, displayName: '  ' }],
]);

rejects('Device', Device, [
  ['offset lastSeenAt', { ...device, lastSeenAt: offsetTime }],
  ['non-null revokedAt type', { ...device, revokedAt: 5 }],
  ['unknown client', { ...device, client: 'desktop' }],
]);

rejects('Passkey', Passkey, [
  ['unknown deviceType', { ...passkey, deviceType: 'hardware' }],
  ['non-array transports', { ...passkey, transports: 'internal' }],
]);

rejects('Invite', Invite, [
  ['non-uuid createdBy', { ...invite, createdBy: notAUuid }],
  ['missing revokedAt', { ...invite, revokedAt: undefined }],
]);

rejects('AuditEvent', AuditEvent, [
  ['missing notify', { ...auditEvent, notify: undefined }],
  ['non-nullable ip', { ...auditEvent, ip: 1 }],
  ['non-object data', { ...auditEvent, data: 'x' }],
]);

test('ErrorBody round-trips with and without details', () => {
  const base = { error: { code: 'not_found', message: 'no such device', requestId: 'req-1' } };
  expect(ErrorBody.parse(base)).toEqual(base);
  const withDetails = { error: { ...base.error, details: { deviceId: uuidA } } };
  expect(ErrorBody.parse(withDetails)).toEqual(withDetails);
});

rejects('ErrorBody', ErrorBody, [
  ['missing requestId', { error: { code: 'not_found', message: 'x' } }],
  ['missing error wrapper', { code: 'not_found', message: 'x', requestId: 'req-1' }],
]);

test('list wraps an item schema', () => {
  const schema = list(User);
  expect(schema.parse({ items: [user, user] })).toEqual({ items: [user, user] });
  expect(schema.parse({ items: [] })).toEqual({ items: [] });
  expect(schema.safeParse({}).success).toBe(false);
  expect(schema.safeParse({ items: [{ ...user, id: notAUuid }] }).success).toBe(false);
});

test('page wraps an item schema with a nullable cursor', () => {
  const schema = page(AuditEvent);
  expect(schema.parse({ items: [auditEvent], nextCursor: null })).toEqual({ items: [auditEvent], nextCursor: null });
  expect(schema.parse({ items: [], nextCursor: 'eyJhdCI6MX0' })).toEqual({ items: [], nextCursor: 'eyJhdCI6MX0' });
  expect(schema.safeParse({ items: [] }).success).toBe(false);
  expect(schema.safeParse({ items: [auditEvent], nextCursor: 3 }).success).toBe(false);
});
