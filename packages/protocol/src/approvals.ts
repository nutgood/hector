import { z } from 'zod';
import { list, NameString, Timestamp } from './common';

export const ToolTier = z.number().int().min(1).max(4);
export type ToolTier = z.infer<typeof ToolTier>;

export const ApprovalStatus = z.enum(['pending', 'approved', 'denied', 'expired']);
export type ApprovalStatus = z.infer<typeof ApprovalStatus>;

export const ApprovalOutcome = z.enum(['approved', 'denied', 'expired']);
export type ApprovalOutcome = z.infer<typeof ApprovalOutcome>;

export const ApprovalRunner = z.object({ id: z.uuid(), name: NameString, kind: z.enum(['personal', 'sandbox']) });
export type ApprovalRunner = z.infer<typeof ApprovalRunner>;

export const Approval = z.object({
  id: z.uuid(),
  threadId: z.uuid(),
  messageId: z.uuid(),
  tool: z.string(),
  input: z.unknown(),
  runnerId: z.uuid().nullable(),
  tier: ToolTier,
  tainted: z.boolean(),
  status: ApprovalStatus,
  createdAt: Timestamp,
  decidedAt: Timestamp.nullable(),
});
export type Approval = z.infer<typeof Approval>;

export const ApprovalList = list(Approval);
export type ApprovalList = z.infer<typeof ApprovalList>;

export const ApprovalResponse = z.object({ approval: Approval });
export type ApprovalResponse = z.infer<typeof ApprovalResponse>;

export const ApprovalListQuery = z.strictObject({ status: ApprovalStatus.optional() });
export type ApprovalListQuery = z.infer<typeof ApprovalListQuery>;

export const ApprovalDecisionRequest = z.strictObject({ decision: z.enum(['approve', 'deny']) });
export type ApprovalDecisionRequest = z.infer<typeof ApprovalDecisionRequest>;
