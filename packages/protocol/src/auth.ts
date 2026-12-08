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

export const NativeSignInRedirect = z.enum(['hector://auth', 'hector-desktop://auth']);
export type NativeSignInRedirect = z.infer<typeof NativeSignInRedirect>;

export const PkceChallenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export type PkceChallenge = z.infer<typeof PkceChallenge>;

export const PkceVerifier = z.string().regex(/^[A-Za-z0-9\-._~]{43,128}$/);
export type PkceVerifier = z.infer<typeof PkceVerifier>;

export const NativeCode = z.string().regex(/^hcn_[A-Za-z0-9_-]{43}$/);
export type NativeCode = z.infer<typeof NativeCode>;

export const NativeCodeRequest = z.strictObject({
  challenge: PkceChallenge,
  redirect: NativeSignInRedirect,
});
export type NativeCodeRequest = z.infer<typeof NativeCodeRequest>;

export const NativeCodeResponse = z.object({ code: NativeCode });
export type NativeCodeResponse = z.infer<typeof NativeCodeResponse>;

export const NativeTokenRequest = z.strictObject({
  code: NativeCode,
  verifier: PkceVerifier,
  device: DeviceInput,
});
export type NativeTokenRequest = z.infer<typeof NativeTokenRequest>;

export const NativeTokenResponse = z.object({ user: User, session: SessionInfo });
export type NativeTokenResponse = z.infer<typeof NativeTokenResponse>;

export const NativeWebSessionRequest = z.strictObject({
  code: NativeCode,
  verifier: PkceVerifier,
  name: NameString.optional(),
});
export type NativeWebSessionRequest = z.infer<typeof NativeWebSessionRequest>;

export const NativeWebSessionResponse = z.object({ user: User });
export type NativeWebSessionResponse = z.infer<typeof NativeWebSessionResponse>;
