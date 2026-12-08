import { z } from 'zod';
import { list, NameString, Timestamp } from './common';

const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const TOP_LEVEL_LABEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const MAX_HOST_LENGTH = 253;

export const SecretName = z.string().regex(SLUG, { error: 'must be a lowercase slug of at most 64 characters' });
export type SecretName = z.infer<typeof SecretName>;

export const IntegrationName = z.string().regex(SLUG, { error: 'must be a lowercase slug of at most 64 characters' });
export type IntegrationName = z.infer<typeof IntegrationName>;

export const SecretKind = z.enum(['password', 'api_key', 'fields', 'oauth']);
export type SecretKind = z.infer<typeof SecretKind>;

export const SecretFieldName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
export type SecretFieldName = z.infer<typeof SecretFieldName>;

export function isAllowedHostPattern(value: string): boolean {
  const host = value.startsWith('*.') ? value.slice(2) : value;
  if (host.length === 0 || host.length > MAX_HOST_LENGTH) return false;
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((label) => HOST_LABEL.test(label))) return false;
  const topLevel = labels.at(-1) ?? '';
  return TOP_LEVEL_LABEL.test(topLevel) && topLevel !== 'localhost';
}

export const AllowedHost = z.string().trim().toLowerCase().refine(isAllowedHostPattern, {
  error: 'must be a public hostname, optionally with one leading *. label, without IP, port or localhost',
});

export const AllowedHosts = z.array(AllowedHost).min(1).max(20);

export function isHttpsHelpUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && url.username === '' && url.password === '' && url.hostname !== '';
}

export const HelpUrl = z.string().max(2048).refine(isHttpsHelpUrl, { error: 'must be an https URL' });

export const SecretField = z.object({ name: SecretFieldName, label: NameString, secret: z.boolean() });
export type SecretField = z.infer<typeof SecretField>;

export const SecretRequest = z
  .object({
    name: SecretName,
    kind: SecretKind,
    purpose: z.string().trim().min(1).max(200),
    allowedHosts: AllowedHosts,
    fields: z.array(SecretField).min(1).max(20).optional(),
    helpUrl: HelpUrl.optional(),
    integration: IntegrationName.optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.kind === 'fields') !== (value.fields !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['fields'], message: 'fields is required for kind fields only' });
    }
    const names = value.fields?.map((field) => field.name) ?? [];
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: 'custom', path: ['fields'], message: 'field names must be unique' });
    }
  });
export type SecretRequest = z.infer<typeof SecretRequest>;

export const SecretValue = z.string().min(1).max(8192);

export const SecretFieldValues = z
  .record(SecretFieldName, SecretValue)
  .refine((value) => Object.keys(value).length > 0 && Object.keys(value).length <= 20, {
    error: 'provide between 1 and 20 fields',
  });
export type SecretFieldValues = z.infer<typeof SecretFieldValues>;

export const AnswerSecretRequest = z
  .strictObject({ value: SecretValue.optional(), fields: SecretFieldValues.optional() })
  .refine((body) => (body.value === undefined) !== (body.fields === undefined), {
    error: 'provide exactly one of value or fields',
  });
export type AnswerSecretRequest = z.infer<typeof AnswerSecretRequest>;

export const UpdateSecretRequest = z
  .strictObject({
    value: SecretValue.optional(),
    fields: SecretFieldValues.optional(),
    allowedHosts: AllowedHosts.optional(),
    integrations: z.array(IntegrationName).max(20).optional(),
  })
  .refine((body) => body.value === undefined || body.fields === undefined, {
    error: 'provide at most one of value or fields',
  })
  .refine((body) => Object.values(body).some((entry) => entry !== undefined), { error: 'provide a change' });
export type UpdateSecretRequest = z.infer<typeof UpdateSecretRequest>;

export const Secret = z.object({
  name: SecretName,
  kind: SecretKind,
  handle: z.string(),
  allowedHosts: z.array(z.string()),
  integrations: z.array(z.string()),
  createdAt: Timestamp,
  rotatedAt: Timestamp.nullable(),
  lastUsedAt: Timestamp.nullable(),
  revokedAt: Timestamp.nullable(),
});
export type Secret = z.infer<typeof Secret>;

export const SecretList = list(Secret);
export type SecretList = z.infer<typeof SecretList>;

export const SecretResponse = z.object({ secret: Secret });
export type SecretResponse = z.infer<typeof SecretResponse>;

export const SecretNameParam = z.strictObject({ name: SecretName });
export type SecretNameParam = z.infer<typeof SecretNameParam>;

export const SecretRequestParam = z.strictObject({ approvalId: z.uuid() });
export type SecretRequestParam = z.infer<typeof SecretRequestParam>;
