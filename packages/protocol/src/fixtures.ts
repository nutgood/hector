import type { AuditEvent, Device, Invite, Passkey, SessionInfo, User } from './common';

export const uuidA = '550e8400-e29b-41d4-a716-446655440000';
export const uuidB = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
export const uuidC = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
export const at = '2026-12-07T10:00:00Z';
export const later = '2027-01-06T10:00:00Z';
export const notAUuid = '550e8400-e29b-41d4-a716-44665544000';
export const offsetTime = '2026-12-07T11:00:00+01:00';

export const tokenBody = 'Aa9-_Aa9-_Aa9-_Aa9-_Aa9-_Aa9-_Aa9-_Aa9-_xxx';
export const inviteToken = `hci_${tokenBody}`;
export const refreshToken = `hct_r_${tokenBody}`;
export const recoveryCode = 'PX3T-8QKM-9WRV-2JNF';
export const recoveryCodes = [
  'AAAA-AAAA-AAAA-AAA1',
  'BBBB-BBBB-BBBB-BBB2',
  'CCCC-CCCC-CCCC-CCC3',
  'DDDD-DDDD-DDDD-DDD4',
  'EEEE-EEEE-EEEE-EEE5',
  'FFFF-FFFF-FFFF-FFF6',
  'GGGG-GGGG-GGGG-GGG7',
  'HHHH-HHHH-HHHH-HHH8',
  'JJJJ-JJJJ-JJJJ-JJJ9',
  'KKKK-KKKK-KKKK-KKL0',
];

export const webauthnJson: Record<string, unknown> = {
  id: 'cred-1',
  rawId: 'cred-1',
  type: 'public-key',
  response: { clientDataJSON: 'eyJjaGFsbGVuZ2UiOiJ4In0' },
};
export const webauthnOptions: Record<string, unknown> = {
  challenge: 'chal-1',
  rp: { name: 'Hector', id: 'example.test' },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
};

export const deviceInput = { name: 'Phone', client: 'native' } as const;

export const user: User = {
  id: uuidA,
  displayName: 'Ada',
  email: 'ada@example.test',
  role: 'admin',
  status: 'active',
  createdAt: at,
};

export const sessionInfo: SessionInfo = {
  deviceId: uuidB,
  accessExpiresAt: at,
  refreshExpiresAt: later,
  accessToken: `hct_a_${tokenBody}`,
  refreshToken,
};

export const device: Device = {
  id: uuidB,
  name: 'Phone',
  client: 'native',
  userAgent: 'HectorCli/1.0',
  createdAt: at,
  lastSeenAt: at,
  lastSeenIp: '203.0.113.7',
  expiresAt: later,
  revokedAt: null,
  revokedReason: null,
  current: true,
};

export const passkey: Passkey = {
  id: uuidC,
  name: 'Pixel face',
  deviceType: 'multiDevice',
  backedUp: true,
  transports: ['hybrid', 'internal'],
  createdAt: at,
  lastUsedAt: null,
};

export const invite: Invite = {
  id: uuidC,
  name: 'Aunt Bea',
  email: null,
  role: 'member',
  createdAt: at,
  expiresAt: later,
  usedAt: null,
  revokedAt: null,
  createdBy: uuidA,
};

export const auditEvent: AuditEvent = {
  id: uuidC,
  at,
  action: 'auth.session_created',
  actorUserId: uuidA,
  subjectUserId: uuidA,
  deviceId: uuidB,
  ip: '203.0.113.7',
  userAgent: 'HectorCli/1.0',
  notify: true,
  data: { client: 'native' },
};

export const auditEventNulls: AuditEvent = {
  id: uuidC,
  at,
  action: 'auth.login_failed',
  actorUserId: null,
  subjectUserId: null,
  deviceId: null,
  ip: null,
  userAgent: null,
  notify: false,
  data: {},
};
