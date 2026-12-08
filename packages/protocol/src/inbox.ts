import { z } from 'zod';
import { ApprovalKind } from './approvals';
import { AttachmentInfo } from './chat';
import { Timestamp } from './common';

export const InboxItemKind = z.enum(['job', 'watch', 'heartbeat', 'approval', 'system', 'digest', 'pursuit']);
export type InboxItemKind = z.infer<typeof InboxItemKind>;

export const InboxPriority = z.enum(['blocker', 'timely', 'normal']);
export type InboxPriority = z.infer<typeof InboxPriority>;

export const InboxFeedback = z.enum(['up', 'down']);
export type InboxFeedback = z.infer<typeof InboxFeedback>;

export const InboxItem = z.object({
  id: z.uuid(),
  kind: InboxItemKind,
  title: z.string(),
  body: z.string(),
  threadId: z.uuid().nullable(),
  jobId: z.uuid().nullable(),
  approvalId: z.uuid().nullable(),
  approvalKind: ApprovalKind.nullable(),
  priority: InboxPriority,
  createdAt: Timestamp,
  readAt: Timestamp.nullable(),
  archivedAt: Timestamp.nullable(),
  feedback: InboxFeedback.nullable(),
  attachments: z.array(AttachmentInfo),
});
export type InboxItem = z.infer<typeof InboxItem>;

export const InboxListQuery = z.strictObject({
  status: z.enum(['unread', 'all']).default('all'),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type InboxListQuery = z.infer<typeof InboxListQuery>;

export const InboxPage = z.object({
  items: z.array(InboxItem),
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().min(0),
});
export type InboxPage = z.infer<typeof InboxPage>;

export const InboxPatch = z.strictObject({
  read: z.boolean().optional(),
  archived: z.boolean().optional(),
  feedback: InboxFeedback.nullable().optional(),
});
export type InboxPatch = z.infer<typeof InboxPatch>;

export const InboxItemResponse = z.object({ item: InboxItem });
export type InboxItemResponse = z.infer<typeof InboxItemResponse>;

export const InboxWsEvent = z.strictObject({ type: z.literal('inbox'), itemId: z.uuid(), priority: InboxPriority });
export type InboxWsEvent = z.infer<typeof InboxWsEvent>;

export const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM');
export type ClockTime = z.infer<typeof ClockTime>;

export const IanaTimezone = z.string().min(1).max(64).refine(isIanaTimezone, 'unknown IANA timezone');

function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const QuietHours = z.object({ start: ClockTime, end: ClockTime });
export type QuietHours = z.infer<typeof QuietHours>;

export const NotificationSettings = z.object({
  timezone: IanaTimezone,
  quietHours: QuietHours.nullable(),
  digestTimes: z
    .array(ClockTime)
    .max(6)
    .refine((times) => new Set(times).size === times.length, 'duplicate digest time'),
  pushBudget: z.number().int().min(0).max(50),
  heartbeatHours: z.number().int().min(0).max(168),
});
export type NotificationSettings = z.infer<typeof NotificationSettings>;

export const NotificationSettingsInput = z.strictObject({
  timezone: NotificationSettings.shape.timezone.optional(),
  quietHours: z.strictObject({ start: ClockTime, end: ClockTime }).nullable().optional(),
  digestTimes: NotificationSettings.shape.digestTimes.optional(),
  pushBudget: NotificationSettings.shape.pushBudget.optional(),
  heartbeatHours: NotificationSettings.shape.heartbeatHours.optional(),
});
export type NotificationSettingsInput = z.infer<typeof NotificationSettingsInput>;

export const WebPushSubscription = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(200) }),
});
export type WebPushSubscription = z.infer<typeof WebPushSubscription>;

export const PushTargetRegister = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('expo'), token: z.string().min(1).max(200) }),
  z.strictObject({ kind: z.literal('webpush'), subscription: WebPushSubscription }),
]);
export type PushTargetRegister = z.infer<typeof PushTargetRegister>;

export const VapidPublicKey = z.object({ publicKey: z.string() });
export type VapidPublicKey = z.infer<typeof VapidPublicKey>;
