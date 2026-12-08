import { z } from 'zod';

export const Role = z.enum(['admin', 'member']);
export type Role = z.infer<typeof Role>;

export const UserStatus = z.enum(['active', 'disabled']);
export type UserStatus = z.infer<typeof UserStatus>;

export const ClientKind = z.enum(['web', 'native', 'cli']);
export type ClientKind = z.infer<typeof ClientKind>;

export const NameString = z.string().trim().min(1).max(80);
export type NameString = z.infer<typeof NameString>;

export const Timestamp = z.iso.datetime({ offset: false });
export type Timestamp = z.infer<typeof Timestamp>;

export const ToolTier = z.number().int().min(1).max(4);
export type ToolTier = z.infer<typeof ToolTier>;

export const EmailString = z.email().max(254);
export type EmailString = z.infer<typeof EmailString>;

export const WebAuthnJson = z.record(z.string(), z.unknown());
export type WebAuthnJson = z.infer<typeof WebAuthnJson>;

export const InviteToken = z.string().regex(/^hci_[A-Za-z0-9_-]{43}$/);
export type InviteToken = z.infer<typeof InviteToken>;

export const RefreshToken = z.string().regex(/^hct_r_[A-Za-z0-9_-]{43}$/);
export type RefreshToken = z.infer<typeof RefreshToken>;

export const RecoveryCode = z.string().min(16).max(40);
export type RecoveryCode = z.infer<typeof RecoveryCode>;

export const DeviceInput = z.strictObject({
  name: NameString,
  client: ClientKind,
});
export type DeviceInput = z.infer<typeof DeviceInput>;

export const User = z.object({
  id: z.uuid(),
  displayName: NameString,
  email: EmailString.nullable(),
  role: Role,
  status: UserStatus,
  createdAt: Timestamp,
});
export type User = z.infer<typeof User>;

export const SessionInfo = z.object({
  deviceId: z.uuid(),
  accessExpiresAt: Timestamp,
  refreshExpiresAt: Timestamp,
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
});
export type SessionInfo = z.infer<typeof SessionInfo>;

export const Device = z.object({
  id: z.uuid(),
  name: NameString,
  client: ClientKind,
  userAgent: z.string(),
  createdAt: Timestamp,
  lastSeenAt: Timestamp,
  lastSeenIp: z.string(),
  expiresAt: Timestamp,
  revokedAt: Timestamp.nullable(),
  revokedReason: z.string().nullable(),
  current: z.boolean(),
});
export type Device = z.infer<typeof Device>;

export const Passkey = z.object({
  id: z.uuid(),
  name: NameString,
  deviceType: z.enum(['singleDevice', 'multiDevice']),
  backedUp: z.boolean(),
  transports: z.array(z.string()),
  createdAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
});
export type Passkey = z.infer<typeof Passkey>;

export const Invite = z.object({
  id: z.uuid(),
  name: NameString,
  email: EmailString.nullable(),
  role: Role,
  createdAt: Timestamp,
  expiresAt: Timestamp,
  usedAt: Timestamp.nullable(),
  revokedAt: Timestamp.nullable(),
  createdBy: z.uuid().nullable(),
});
export type Invite = z.infer<typeof Invite>;

export const AuditEvent = z.object({
  id: z.uuid(),
  at: Timestamp,
  action: z.string(),
  actorUserId: z.uuid().nullable(),
  subjectUserId: z.uuid().nullable(),
  deviceId: z.uuid().nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  notify: z.boolean(),
  data: z.record(z.string(), z.unknown()),
});
export type AuditEvent = z.infer<typeof AuditEvent>;

export const ErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

export function page<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}

export function list<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item) });
}
