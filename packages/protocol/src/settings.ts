import { z } from 'zod';
import { ModelId } from './chat';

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

export const AdminSettings = z.object({
  embeddingModel: ModelId.nullable(),
  webSearch: WebSearchSettings.nullable(),
  toolPolicy: ToolPolicy,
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
});
export type UpdateAdminSettingsRequest = z.infer<typeof UpdateAdminSettingsRequest>;

export const UserSettings = z.object({ bypassApprovals: z.boolean() });
export type UserSettings = z.infer<typeof UserSettings>;

export const UpdateUserSettingsRequest = z.strictObject({ bypassApprovals: z.boolean() });
export type UpdateUserSettingsRequest = z.infer<typeof UpdateUserSettingsRequest>;
