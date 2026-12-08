import { z } from 'zod';
import { ProviderKind, ProviderModel } from './chat';
import { NameString } from './common';

const HttpBaseUrl = z.url({ protocol: /^https?$/ });

const baseUrlIssue = 'baseUrl is required for openai_compatible and must be absent for other kinds';

export const ProvidersFileEntry = z
  .strictObject({
    name: NameString,
    kind: ProviderKind,
    baseUrl: HttpBaseUrl.optional(),
    apiKey: z.string().min(1).optional(),
    models: z.union([z.literal('auto'), z.array(ProviderModel).min(1).max(50)]),
    enabled: z.boolean().default(true),
  })
  .refine((entry) => (entry.kind === 'openai_compatible') === (entry.baseUrl !== undefined), {
    message: baseUrlIssue,
    path: ['baseUrl'],
  });
export type ProvidersFileEntry = z.infer<typeof ProvidersFileEntry>;

export const ProvidersFileChainEntry = z
  .string()
  .min(3)
  .regex(/^[^/]+\/.+$/, { error: 'must be providerName/modelId' });
export type ProvidersFileChainEntry = z.infer<typeof ProvidersFileChainEntry>;

export const ProvidersFile = z
  .strictObject({
    providers: z.array(ProvidersFileEntry),
    defaultChain: z.array(ProvidersFileChainEntry).max(5).optional(),
  })
  .refine((file) => new Set(file.providers.map((entry) => entry.name)).size === file.providers.length, {
    message: 'provider names must be unique',
    path: ['providers'],
  });
export type ProvidersFile = z.infer<typeof ProvidersFile>;
