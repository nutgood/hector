import { z } from 'zod';
import { AuditEvent, Device, list, NameString, Passkey, page, User, WebAuthnJson } from './common';

export const MeResponse = z.object({ user: User });
export type MeResponse = z.infer<typeof MeResponse>;

export const UpdateMeRequest = z.strictObject({ displayName: NameString });
export type UpdateMeRequest = z.infer<typeof UpdateMeRequest>;

export const DeviceList = list(Device);
export type DeviceList = z.infer<typeof DeviceList>;

export const PasskeyList = list(Passkey);
export type PasskeyList = z.infer<typeof PasskeyList>;

export const AddPasskeyOptionsRequest = z.strictObject({});
export type AddPasskeyOptionsRequest = z.infer<typeof AddPasskeyOptionsRequest>;

export const AddPasskeyOptionsResponse = z.object({
  challengeId: z.uuid(),
  options: WebAuthnJson,
});
export type AddPasskeyOptionsResponse = z.infer<typeof AddPasskeyOptionsResponse>;

export const AddPasskeyVerifyRequest = z.strictObject({
  challengeId: z.uuid(),
  response: WebAuthnJson,
  name: NameString.optional(),
});
export type AddPasskeyVerifyRequest = z.infer<typeof AddPasskeyVerifyRequest>;

export const PasskeyResponse = z.object({ passkey: Passkey });
export type PasskeyResponse = z.infer<typeof PasskeyResponse>;

export const RenamePasskeyRequest = z.strictObject({ name: NameString });
export type RenamePasskeyRequest = z.infer<typeof RenamePasskeyRequest>;

export const RegenerateRecoveryCodesRequest = z.strictObject({});
export type RegenerateRecoveryCodesRequest = z.infer<typeof RegenerateRecoveryCodesRequest>;

export const RecoveryCodesResponse = z.object({ recoveryCodes: z.array(z.string()).length(10) });
export type RecoveryCodesResponse = z.infer<typeof RecoveryCodesResponse>;

export const AuditQuery = z.strictObject({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AuditQuery = z.infer<typeof AuditQuery>;

export const AuditPage = page(AuditEvent);
export type AuditPage = z.infer<typeof AuditPage>;

export const IdParam = z.strictObject({ id: z.uuid() });
export type IdParam = z.infer<typeof IdParam>;
