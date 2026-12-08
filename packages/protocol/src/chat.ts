import { z } from 'zod';
import { ApprovalKind, ApprovalOutcome, ApprovalPayload, ApprovalRunner } from './approvals';
import { list, NameString, Timestamp, ToolTier } from './common';

export const ProviderKind = z.enum(['openai_compatible', 'openai', 'anthropic']);
export type ProviderKind = z.infer<typeof ProviderKind>;

export const ModelId = z.string().regex(/^[0-9a-f-]{36}\/.+$/, {
  error: 'must be providerId/modelId with a lowercase provider uuid',
});
export type ModelId = z.infer<typeof ModelId>;

export const ProviderModel = z.string().min(1).max(200);
export type ProviderModel = z.infer<typeof ProviderModel>;

const HttpBaseUrl = z.url({ protocol: /^https?$/ });

const baseUrlIssue = 'baseUrl is required for openai_compatible and must be absent for other kinds';

function modelsAllowed(models: string[] | undefined, modelsAuto: boolean | undefined): boolean {
  return models === undefined || modelsAuto === true || models.length >= 1;
}

function baseUrlPresent(baseUrl: string | null | undefined): boolean {
  return baseUrl !== null && baseUrl !== undefined;
}

export const ProviderSource = z.enum(['ui', 'config']);
export type ProviderSource = z.infer<typeof ProviderSource>;

export const Provider = z.object({
  id: z.uuid(),
  name: NameString,
  kind: ProviderKind,
  baseUrl: z.url().nullable(),
  models: z.array(z.string()),
  enabled: z.boolean(),
  modelsAuto: z.boolean(),
  source: ProviderSource,
  hasApiKey: z.boolean(),
  createdAt: Timestamp,
});
export type Provider = z.infer<typeof Provider>;

export const ProviderResponse = z.object({ provider: Provider });
export type ProviderResponse = z.infer<typeof ProviderResponse>;

export const ProviderList = list(Provider);
export type ProviderList = z.infer<typeof ProviderList>;

export const CreateProviderRequest = z
  .strictObject({
    name: NameString,
    kind: ProviderKind,
    baseUrl: HttpBaseUrl.optional(),
    apiKey: z.string().min(1).optional(),
    models: z.array(ProviderModel).max(50),
    modelsAuto: z.boolean().optional(),
    enabled: z.boolean(),
  })
  .refine((value) => (value.kind === 'openai_compatible') === baseUrlPresent(value.baseUrl), {
    message: baseUrlIssue,
    path: ['baseUrl'],
  })
  .refine((value) => modelsAllowed(value.models, value.modelsAuto), {
    message: 'models must contain at least one id unless modelsAuto is true',
    path: ['models'],
  });
export type CreateProviderRequest = z.infer<typeof CreateProviderRequest>;

export const UpdateProviderRequest = z
  .strictObject({
    name: NameString.optional(),
    kind: ProviderKind.optional(),
    baseUrl: HttpBaseUrl.nullable().optional(),
    apiKey: z.string().min(1).nullable().optional(),
    models: z.array(ProviderModel).max(50).optional(),
    modelsAuto: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.kind === undefined ||
      value.baseUrl === undefined ||
      (value.kind === 'openai_compatible') === baseUrlPresent(value.baseUrl),
    { message: baseUrlIssue, path: ['baseUrl'] },
  )
  .refine((value) => modelsAllowed(value.models, value.modelsAuto), {
    message: 'models must contain at least one id unless modelsAuto is true',
    path: ['models'],
  });
export type UpdateProviderRequest = z.infer<typeof UpdateProviderRequest>;

export const ProbeErrorCode = z.enum(['unreachable', 'timeout', 'unauthorized', 'bad_response']);
export type ProbeErrorCode = z.infer<typeof ProbeErrorCode>;

export const ProbeResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), models: z.array(z.string()), latencyMs: z.number().int().nonnegative() }),
  z.object({ ok: z.literal(false), error: ProbeErrorCode, status: z.number().int().optional() }),
]);
export type ProbeResult = z.infer<typeof ProbeResult>;

export const ChatProbeResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), latencyMs: z.number().int().nonnegative() }),
  z.object({ ok: z.literal(false), error: ProbeErrorCode, status: z.number().int().optional() }),
]);
export type ChatProbeResult = z.infer<typeof ChatProbeResult>;

export const ProbeProviderRequest = z
  .strictObject({
    providerId: z.uuid().optional(),
    kind: ProviderKind.optional(),
    baseUrl: HttpBaseUrl.optional(),
    apiKey: z.string().min(1).optional(),
    model: ProviderModel.optional(),
  })
  .refine((value) => value.providerId !== undefined || value.kind !== undefined, {
    message: 'kind is required without providerId',
    path: ['kind'],
  })
  .refine(
    (value) => value.kind === undefined || (value.kind === 'openai_compatible') === baseUrlPresent(value.baseUrl),
    { message: baseUrlIssue, path: ['baseUrl'] },
  );
export type ProbeProviderRequest = z.infer<typeof ProbeProviderRequest>;

export const ProbeProviderResponse = z.object({
  models: ProbeResult,
  chat: ChatProbeResult.optional(),
});
export type ProbeProviderResponse = z.infer<typeof ProbeProviderResponse>;

export const Model = z.object({
  id: ModelId,
  providerName: NameString,
  modelId: ProviderModel,
});
export type Model = z.infer<typeof Model>;

export const ModelList = z.object({
  items: z.array(Model),
  defaultChain: z.array(ModelId),
});
export type ModelList = z.infer<typeof ModelList>;

export const ModelChain = z.object({ chain: z.array(ModelId) });
export type ModelChain = z.infer<typeof ModelChain>;

export const ModelChainRequest = z.strictObject({
  chain: z.array(ModelId).min(1).max(5),
});
export type ModelChainRequest = z.infer<typeof ModelChainRequest>;

export const ThreadTitle = z.string().trim().min(1).max(200);
export type ThreadTitle = z.infer<typeof ThreadTitle>;

export const AbsolutePath = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => value.startsWith('/'), { message: 'must be an absolute path' });
export type AbsolutePath = z.infer<typeof AbsolutePath>;

export const Thread = z.object({
  id: z.uuid(),
  title: ThreadTitle,
  model: ModelId.nullable(),
  runnerId: z.uuid().nullable().optional(),
  cwd: z.string().nullable().optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Thread = z.infer<typeof Thread>;

export const ThreadList = list(Thread);
export type ThreadList = z.infer<typeof ThreadList>;

export const ThreadResponse = z.object({ thread: Thread });
export type ThreadResponse = z.infer<typeof ThreadResponse>;

export const MessageRole = z.enum(['user', 'assistant']);
export type MessageRole = z.infer<typeof MessageRole>;

export const MessageStatus = z.enum(['complete', 'streaming', 'error', 'cancelled']);
export type MessageStatus = z.infer<typeof MessageStatus>;

export const TokenUsage = z.object({
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
});
export type TokenUsage = z.infer<typeof TokenUsage>;

export const AttachmentInfo = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(255),
  mediaType: z.string().min(1).max(127),
  size: z.number().int().min(0),
});
export type AttachmentInfo = z.infer<typeof AttachmentInfo>;

const TOOL_THUMBNAIL_MAX_BYTES = 200 * 1024;
export const ToolImageMediaType = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export type ToolImageMediaType = z.infer<typeof ToolImageMediaType>;
export const ToolThumbnail = z.object({
  mediaType: ToolImageMediaType,
  data: z
    .string()
    .max(Math.ceil(TOOL_THUMBNAIL_MAX_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/),
});
export type ToolThumbnail = z.infer<typeof ToolThumbnail>;

const toolResultFields = {
  type: z.literal('tool-result'),
  id: z.string(),
  name: z.string(),
  output: z.unknown(),
  isError: z.boolean(),
  thumbnail: ToolThumbnail.optional(),
  thumbnailOmitted: z.literal(true).optional(),
};

export const MessagePart = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('tool-call'), id: z.string(), name: z.string(), input: z.unknown() }),
  z.object(toolResultFields),
]);
export type MessagePart = z.infer<typeof MessagePart>;

export const Message = z.object({
  id: z.uuid(),
  role: MessageRole,
  content: z.string(),
  parts: z.array(MessagePart),
  attachments: z.array(AttachmentInfo),
  model: z.string().nullable(),
  status: MessageStatus,
  error: z.string().nullable(),
  usage: TokenUsage.nullable(),
  createdAt: Timestamp,
});
export type Message = z.infer<typeof Message>;

export const ThreadDetail = z.object({
  thread: Thread,
  messages: z.array(Message),
});
export type ThreadDetail = z.infer<typeof ThreadDetail>;

export const CreateThreadRequest = z.strictObject({
  title: ThreadTitle.optional(),
  model: ModelId.optional(),
});
export type CreateThreadRequest = z.infer<typeof CreateThreadRequest>;

export const UpdateThreadRequest = z.strictObject({
  title: ThreadTitle.optional(),
  model: ModelId.nullable().optional(),
  runnerId: z
    .union([z.uuid(), z.literal('sandbox')])
    .nullable()
    .optional(),
  cwd: AbsolutePath.nullable().optional(),
});
export type UpdateThreadRequest = z.infer<typeof UpdateThreadRequest>;

export const SendMessageRequest = z
  .strictObject({
    content: z.string().max(32000),
    attachmentIds: z.array(z.uuid()).max(10),
  })
  .refine((value) => value.content !== '' || value.attachmentIds.length > 0, {
    message: 'provide content or at least one attachment',
  });
export type SendMessageRequest = z.infer<typeof SendMessageRequest>;

export const AttachmentResponse = z.object({ attachment: AttachmentInfo });
export type AttachmentResponse = z.infer<typeof AttachmentResponse>;

export const StreamEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), model: z.string() }),
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('tool-call'), id: z.string(), name: z.string(), input: z.unknown() }),
  z.object(toolResultFields),
  z.object({ type: z.literal('tool-output'), id: z.string(), stream: z.enum(['stdout', 'stderr']), data: z.string() }),
  z.object({
    type: z.literal('approval-request'),
    approvalId: z.uuid(),
    kind: ApprovalKind.default('tool'),
    reason: z.string().nullable().default(null),
    tool: z.string(),
    input: z.unknown(),
    payload: ApprovalPayload.nullable().default(null),
    tier: ToolTier,
    tainted: z.boolean(),
    runner: ApprovalRunner.nullable(),
  }),
  z.object({ type: z.literal('approval-resolved'), approvalId: z.uuid(), decision: ApprovalOutcome }),
  z.object({ type: z.literal('finish'), model: z.string(), usage: TokenUsage }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
export type StreamEvent = z.infer<typeof StreamEvent>;
