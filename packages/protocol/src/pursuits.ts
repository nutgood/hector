import { z } from 'zod';
import { ModelId } from './chat';
import { Timestamp } from './common';
import { InboxFeedback } from './inbox';

export const PursuitStatus = z.enum(['queued', 'running', 'done', 'failed', 'stopped']);
export type PursuitStatus = z.infer<typeof PursuitStatus>;

export const PursuitUsage = z.object({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
});
export type PursuitUsage = z.infer<typeof PursuitUsage>;

export const Pursuit = z.object({
  id: z.uuid(),
  title: z.string(),
  goal: z.string(),
  why: z.string(),
  status: PursuitStatus,
  parentId: z.uuid().nullable(),
  depth: z.number().int().min(0),
  threadId: z.uuid().nullable(),
  runnerId: z.uuid().nullable(),
  model: z.string().nullable(),
  steps: z.number().int().min(0),
  usage: PursuitUsage,
  deliverableItemId: z.uuid().nullable(),
  stopRequestedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  error: z.string().nullable(),
});
export type Pursuit = z.infer<typeof Pursuit>;

export const PursuitListQuery = z.strictObject({ status: PursuitStatus.optional() });
export type PursuitListQuery = z.infer<typeof PursuitListQuery>;

export const PursuitList = z.object({ pursuits: z.array(Pursuit) });
export type PursuitList = z.infer<typeof PursuitList>;

export const PursuitResponse = z.object({ pursuit: Pursuit });
export type PursuitResponse = z.infer<typeof PursuitResponse>;

export const PursuitDeliverable = z.object({
  id: z.uuid(),
  title: z.string(),
  createdAt: Timestamp,
  readAt: Timestamp.nullable(),
  feedback: InboxFeedback.nullable(),
});
export type PursuitDeliverable = z.infer<typeof PursuitDeliverable>;

export const PursuitDetail = z.object({
  pursuit: Pursuit,
  children: z.array(Pursuit),
  deliverable: PursuitDeliverable.nullable(),
});
export type PursuitDetail = z.infer<typeof PursuitDetail>;

export const AdminPursuit = Pursuit.extend({ userId: z.uuid(), displayName: z.string() });
export type AdminPursuit = z.infer<typeof AdminPursuit>;

export const AdminPursuitList = z.object({ pursuits: z.array(AdminPursuit) });
export type AdminPursuitList = z.infer<typeof AdminPursuitList>;

export const PursuitRunner = z.union([z.literal('sandbox'), z.uuid()]);
export type PursuitRunner = z.infer<typeof PursuitRunner>;

export const PursuitSettings = z.object({
  enabled: z.boolean(),
  pursuitRunner: PursuitRunner,
  pursuitModel: z.array(ModelId).nullable(),
  perDay: z.number().int().min(1).max(10),
});
export type PursuitSettings = z.infer<typeof PursuitSettings>;

export const PursuitSettingsInput = z.strictObject({
  enabled: PursuitSettings.shape.enabled.optional(),
  pursuitRunner: PursuitRunner.optional(),
  pursuitModel: z.array(ModelId).min(1).max(5).nullable().optional(),
  perDay: PursuitSettings.shape.perDay.optional(),
});
export type PursuitSettingsInput = z.infer<typeof PursuitSettingsInput>;

export const PursuitMaxSteps = z.number().int().min(5).max(200);
export const PursuitMaxMinutes = z.number().int().min(5).max(240);
