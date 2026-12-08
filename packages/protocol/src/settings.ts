import { z } from 'zod';
import { ModelId } from './chat';
import { NotificationSettings, NotificationSettingsInput } from './inbox';
import { PursuitMaxMinutes, PursuitMaxSteps, PursuitSettings, PursuitSettingsInput } from './pursuits';

export const WebSearchProvider = z.enum(['exa', 'brave', 'searxng']);
export type WebSearchProvider = z.infer<typeof WebSearchProvider>;

export const WebSearchSettings = z.object({
  provider: WebSearchProvider,
  baseUrl: z.url().nullable(),
  hasApiKey: z.boolean(),
});
export type WebSearchSettings = z.infer<typeof WebSearchSettings>;

export const ToolPolicy = z.record(z.string().min(1).max(200), z.enum(['allow', 'deny']));
export type ToolPolicy = z.infer<typeof ToolPolicy>;

export const McpServerName = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/, 'letters, digits, "_" and "-", at most 32 characters');

export const McpServerSettings = z.object({
  name: McpServerName,
  url: z.url(),
  allowPrivate: z.boolean(),
  hasHeaders: z.boolean(),
});
export type McpServerSettings = z.infer<typeof McpServerSettings>;

export const McpServerInput = z.strictObject({
  name: McpServerName,
  url: z.url({ protocol: /^https?$/ }).max(2048),
  headers: z
    .record(z.string().regex(/^[A-Za-z0-9-]{1,100}$/, 'invalid header name'), z.string().max(4000))
    .refine((headers) => Object.keys(headers).length <= 20, 'at most 20 headers')
    .optional(),
  allowPrivate: z.boolean().optional(),
});
export type McpServerInput = z.infer<typeof McpServerInput>;

export const McpServerInputList = z
  .array(McpServerInput)
  .max(20)
  .refine((servers) => new Set(servers.map((server) => server.name)).size === servers.length, 'duplicate server name');

export const DefaultModelChain = z.array(ModelId).max(5);
export type DefaultModelChain = z.infer<typeof DefaultModelChain>;

export const AdminSettings = z.object({
  embeddingModel: ModelId.nullable(),
  webSearch: WebSearchSettings.nullable(),
  toolPolicy: ToolPolicy,
  mcpServers: z.array(McpServerSettings),
  trustedMcpServers: z.array(McpServerName),
  defaultModelChain: DefaultModelChain,
  pursuitsPaused: z.boolean(),
  maxSteps: PursuitMaxSteps,
  maxMinutes: PursuitMaxMinutes,
});
export type AdminSettings = z.infer<typeof AdminSettings>;

export const WebSearchSettingsInput = z.strictObject({
  provider: WebSearchProvider,
  apiKey: z.string().min(1).max(500).optional(),
  baseUrl: z.url({ protocol: /^https?$/ }).optional(),
});
export type WebSearchSettingsInput = z.infer<typeof WebSearchSettingsInput>;

export const UpdateAdminSettingsRequest = z.strictObject({
  embeddingModel: ModelId.nullable().optional(),
  webSearch: WebSearchSettingsInput.nullable().optional(),
  toolPolicy: ToolPolicy.optional(),
  mcpServers: McpServerInputList.optional(),
  trustedMcpServers: z.array(McpServerName).max(100).optional(),
  defaultModelChain: DefaultModelChain.optional(),
  pursuitsPaused: z.boolean().optional(),
  maxSteps: PursuitMaxSteps.optional(),
  maxMinutes: PursuitMaxMinutes.optional(),
});
export type UpdateAdminSettingsRequest = z.infer<typeof UpdateAdminSettingsRequest>;

export const UserSettings = z.object({
  bypassApprovals: z.boolean(),
  notifications: NotificationSettings,
  pursuits: PursuitSettings,
  pursuitsPaused: z.boolean(),
});
export type UserSettings = z.infer<typeof UserSettings>;

export const UpdateUserSettingsRequest = z.strictObject({
  bypassApprovals: z.boolean().optional(),
  notifications: NotificationSettingsInput.optional(),
  pursuits: PursuitSettingsInput.optional(),
});
export type UpdateUserSettingsRequest = z.infer<typeof UpdateUserSettingsRequest>;
