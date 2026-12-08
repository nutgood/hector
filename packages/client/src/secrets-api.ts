import type {
  AnswerSecretRequest,
  OAuthStartRequest,
  Secret,
  SecretField,
  SecretKind,
  SecretRequest,
  UpdateSecretRequest,
} from '@hector/protocol';
import {
  isAllowedHostPattern,
  OAuthStartResponse,
  SecretList,
  SecretRequest as SecretRequestSchema,
  SecretResponse,
} from '@hector/protocol';
import type { Api } from './api';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type SecretValues = Record<string, string>;

export function listSecrets(client: Api): Promise<Secret[]> {
  return client.request('/secrets', 'GET', SecretList).then((data) => data.items);
}

export function answerSecretRequest(client: Api, approvalId: string, body: AnswerSecretRequest): Promise<Secret> {
  return client
    .request(`/secrets/requests/${encodeURIComponent(approvalId)}`, 'POST', SecretResponse, body)
    .then((data) => data.secret);
}

export function updateSecret(client: Api, name: string, body: UpdateSecretRequest): Promise<Secret> {
  return client
    .request(`/secrets/${encodeURIComponent(name)}`, 'PUT', SecretResponse, body)
    .then((data) => data.secret);
}

export function revokeSecret(client: Api, name: string): Promise<void> {
  return client.requestVoid(`/secrets/${encodeURIComponent(name)}`, 'DELETE');
}

export function startOAuth(client: Api, approvalId: string): Promise<string> {
  const body: OAuthStartRequest = { approval: approvalId };
  return client.request('/oauth/start', 'POST', OAuthStartResponse, body).then((data) => data.url);
}

export function oauthStartPath(approvalId: string): string {
  return `/api/v1/oauth/start?approval=${encodeURIComponent(approvalId)}`;
}

export interface OAuthOpeners {
  browserTab: boolean;
  desktop: boolean;
  openTab(url: string): Promise<unknown>;
  openExternal(url: string): Promise<unknown>;
  openAuthSession(url: string): Promise<unknown>;
}

export async function launchOAuth(client: Api, approvalId: string, origin: string, open: OAuthOpeners): Promise<void> {
  if (open.browserTab && !open.desktop) {
    await open.openTab(`${origin}${oauthStartPath(approvalId)}`);
    return;
  }
  const url = await startOAuth(client, approvalId);
  await (open.desktop ? open.openExternal(url) : open.openAuthSession(url));
}

export function secretRequestOf(approval: { kind: string; payload: unknown }): SecretRequest | null {
  if (approval.kind !== 'secret') return null;
  const parsed = SecretRequestSchema.safeParse(approval.payload);
  return parsed.success ? parsed.data : null;
}

export function secretHandle(name: string): string {
  return `secret://${name}`;
}

export function valueFields(kind: SecretKind, fields?: SecretField[]): SecretField[] {
  if (kind === 'password') return [{ name: 'value', label: 'Password', secret: true }];
  if (kind === 'api_key') return [{ name: 'value', label: 'API key', secret: true }];
  if (kind === 'fields') return fields ?? [];
  return [];
}

function filled(value: string | undefined): value is string {
  return value !== undefined && value.trim().length > 0;
}

export function answerBody(
  request: Pick<SecretRequest, 'kind' | 'fields'>,
  values: SecretValues,
): AnswerSecretRequest | null {
  if (request.kind === 'oauth') return null;
  if (request.kind === 'password' || request.kind === 'api_key') {
    return filled(values.value) ? { value: values.value } : null;
  }
  const fields: SecretValues = {};
  for (const field of request.fields ?? []) {
    const value = values[field.name];
    if (!filled(value)) return null;
    fields[field.name] = value;
  }
  return Object.keys(fields).length > 0 ? { fields } : null;
}

export function parseHosts(text: string): { hosts: string[]; invalid: string[] } {
  const entries = [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length > 0),
    ),
  ];
  return {
    hosts: entries.filter(isAllowedHostPattern),
    invalid: entries.filter((entry) => !isAllowedHostPattern(entry)),
  };
}

export function canRotateValue(kind: SecretKind): boolean {
  return kind === 'password' || kind === 'api_key';
}

export type RotateResult = { body: UpdateSecretRequest } | { error: string };

function sameHosts(a: string[], b: string[]): boolean {
  return a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
}

export function rotateBody(
  secret: Pick<Secret, 'kind' | 'allowedHosts'>,
  value: string,
  hostsText: string,
): RotateResult {
  const { hosts, invalid } = parseHosts(hostsText);
  if (invalid.length > 0) return { error: `Not a public hostname: ${invalid.join(', ')}` };
  if (hosts.length === 0) return { error: 'Add at least one host.' };
  if (hosts.length > 20) return { error: 'At most 20 hosts.' };
  const body: UpdateSecretRequest = {};
  if (canRotateValue(secret.kind) && filled(value)) body.value = value;
  if (!sameHosts(hosts, secret.allowedHosts)) body.allowedHosts = hosts;
  if (body.value === undefined && body.allowedHosts === undefined) return { error: 'Nothing to change.' };
  return { body };
}

const KIND_LABELS: Record<SecretKind, string> = {
  password: 'password',
  api_key: 'api key',
  fields: 'fields',
  oauth: 'oauth',
};

export function secretKindLabel(kind: SecretKind): string {
  return KIND_LABELS[kind];
}

export function lastUsedText(lastUsedAt: string | null, now: Date): string {
  if (lastUsedAt === null) return 'never used';
  const elapsed = Math.max(0, now.getTime() - new Date(lastUsedAt).getTime());
  if (elapsed < MINUTE_MS) return 'used just now';
  if (elapsed < HOUR_MS) return `used ${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (elapsed < DAY_MS) return `used ${Math.floor(elapsed / HOUR_MS)} h ago`;
  if (elapsed < 30 * DAY_MS) return `used ${Math.floor(elapsed / DAY_MS)} d ago`;
  const date = new Date(lastUsedAt);
  return `used ${MONTHS[date.getMonth()] ?? ''} ${date.getDate()}`;
}

export function splitSecrets(secrets: Secret[]): { active: Secret[]; revoked: Secret[] } {
  return {
    active: secrets.filter((secret) => secret.revokedAt === null),
    revoked: secrets.filter((secret) => secret.revokedAt !== null),
  };
}
