import { z } from 'zod';
import { list, NameString, Timestamp } from './common';

export const ProviderKind = z.enum(['openai_compatible', 'openai', 'anthropic']);
export type ProviderKind = z.infer<typeof ProviderKind>;

export const ModelId = z.string().regex(/^[0-9a-f-]{36}\/.+$/, {
  error: 'must be providerId/modelId with a lowercase provider uuid',
});
export type ModelId = z.infer<typeof ModelId>;

export const ProviderModel = z.string().min(1).max(200);
export type ProviderModel = z.infer<typeof ProviderModel>;

const ProviderModels = z.array(ProviderModel).min(1).max(50);

const HttpBaseUrl = z.url({ protocol: /^https?$/ });

const baseUrlIssue = 'baseUrl is required for openai_compatible and must be absent for other kinds';

function baseUrlPresent(baseUrl: string | null | undefined): boolean {
  return baseUrl !== null && baseUrl !== undefined;
}

export const Provider = z.object({
  id: z.uuid(),
  name: NameString,
  kind: ProviderKind,
  baseUrl: z.url().nullable(),
  models: z.array(z.string()),
  enabled: z.boolean(),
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
    models: ProviderModels,
    enabled: z.boolean(),
  })
  .refine((value) => (value.kind === 'openai_compatible') === baseUrlPresent(value.baseUrl), {
    message: baseUrlIssue,
    path: ['baseUrl'],
  });
export type CreateProviderRequest = z.infer<typeof CreateProviderRequest>;

export const UpdateProviderRequest = z
  .strictObject({
    name: NameString.optional(),
    kind: ProviderKind.optional(),
    baseUrl: HttpBaseUrl.nullable().optional(),
    apiKey: z.string().min(1).nullable().optional(),
    models: ProviderModels.optional(),
    enabled: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.kind === undefined ||
      value.baseUrl === undefined ||
      (value.kind === 'openai_compatible') === baseUrlPresent(value.baseUrl),
    { message: baseUrlIssue, path: ['baseUrl'] },
  );
export type UpdateProviderRequest = z.infer<typeof UpdateProviderRequest>;

export const Model = z.object({
  id: ModelId,
  providerName: NameString,
  modelId: ProviderModel,
});
export type Model = z.infer<typeof Model>;

export const ModelList = list(Model);
export type ModelList = z.infer<typeof ModelList>;

export const ModelChain = z.object({ chain: z.array(ModelId) });
export type ModelChain = z.infer<typeof ModelChain>;

export const ModelChainRequest = z.strictObject({
  chain: z.array(ModelId).min(1).max(5),
});
export type ModelChainRequest = z.infer<typeof ModelChainRequest>;
