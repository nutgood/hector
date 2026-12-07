import { z } from 'zod';
import {
  DeviceInput,
  InviteToken,
  NameString,
  RecoveryCode,
  RefreshToken,
  Role,
  SessionInfo,
  User,
  WebAuthnJson,
} from './common';

export const InviteOptionsRequest = z.strictObject({ token: InviteToken });
export type InviteOptionsRequest = z.infer<typeof InviteOptionsRequest>;

export const InviteOptionsResponse = z.object({
  challengeId: z.uuid(),
  options: WebAuthnJson,
  invite: z.object({ name: NameString, role: Role }),
});
export type InviteOptionsResponse = z.infer<typeof InviteOptionsResponse>;

export const InviteVerifyRequest = z.strictObject({
  challengeId: z.uuid(),
  token: InviteToken,
  response: WebAuthnJson,
  device: DeviceInput,
});
export type InviteVerifyRequest = z.infer<typeof InviteVerifyRequest>;

export const InviteVerifyResponse = z.object({
  user: User,
  recoveryCodes: z.array(z.string()).length(10),
  session: SessionInfo,
});
export type InviteVerifyResponse = z.infer<typeof InviteVerifyResponse>;

export const LoginOptionsRequest = z.strictObject({});
export type LoginOptionsRequest = z.infer<typeof LoginOptionsRequest>;

export const LoginOptionsResponse = z.object({
  challengeId: z.uuid(),
  options: WebAuthnJson,
});
export type LoginOptionsResponse = z.infer<typeof LoginOptionsResponse>;

export const LoginVerifyRequest = z.strictObject({
  challengeId: z.uuid(),
  response: WebAuthnJson,
  device: DeviceInput,
});
export type LoginVerifyRequest = z.infer<typeof LoginVerifyRequest>;

export const LoginVerifyResponse = z.object({
  user: User,
  session: SessionInfo,
});
export type LoginVerifyResponse = z.infer<typeof LoginVerifyResponse>;

export const RecoveryOptionsRequest = z.strictObject({ code: RecoveryCode });
export type RecoveryOptionsRequest = z.infer<typeof RecoveryOptionsRequest>;

export const RecoveryOptionsResponse = z.object({
  challengeId: z.uuid(),
  options: WebAuthnJson,
});
export type RecoveryOptionsResponse = z.infer<typeof RecoveryOptionsResponse>;

export const RecoveryVerifyRequest = z.strictObject({
  challengeId: z.uuid(),
  code: RecoveryCode,
  response: WebAuthnJson,
  device: DeviceInput,
});
export type RecoveryVerifyRequest = z.infer<typeof RecoveryVerifyRequest>;

export const RecoveryVerifyResponse = z.object({
  user: User,
  session: SessionInfo,
  remainingRecoveryCodes: z.number().int().min(0),
});
export type RecoveryVerifyResponse = z.infer<typeof RecoveryVerifyResponse>;

export const RefreshRequest = z.strictObject({ refreshToken: RefreshToken.optional() });
export type RefreshRequest = z.infer<typeof RefreshRequest>;

export const RefreshResponse = z.object({ session: SessionInfo });
export type RefreshResponse = z.infer<typeof RefreshResponse>;
