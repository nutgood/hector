import { z } from 'zod';
import { EmailString, Invite, InviteToken, list, NameString, Role, User } from './common';

export const UserList = list(User);
export type UserList = z.infer<typeof UserList>;

export const UserResponse = z.object({ user: User });
export type UserResponse = z.infer<typeof UserResponse>;

export const InviteList = list(Invite);
export type InviteList = z.infer<typeof InviteList>;

export const CreateInviteRequest = z.strictObject({
  name: NameString,
  email: EmailString.optional(),
  role: Role,
  ttlHours: z.number().int().min(1).max(24).default(24),
});
export type CreateInviteRequest = z.infer<typeof CreateInviteRequest>;

export const CreateInviteResponse = z.object({
  invite: Invite,
  token: InviteToken,
  url: z.url(),
});
export type CreateInviteResponse = z.infer<typeof CreateInviteResponse>;
