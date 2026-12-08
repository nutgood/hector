import { expect, test } from 'bun:test';
import type { AnswerSecretRequest, Secret, SecretRequest } from '@hector/protocol';
import type { Api, FetchLike } from './api';
import { ApiError, createApi } from './api';
import {
  answerBody,
  answerSecretRequest,
  lastUsedText,
  launchOAuth,
  listSecrets,
  type OAuthOpeners,
  oauthStartPath,
  parseHosts,
  type RotateResult,
  revokeSecret,
  rotateBody,
  secretKindLabel,
  secretRequestOf,
  splitSecrets,
  startOAuth,
  updateSecret,
  valueFields,
} from './secrets-api';

const approvalId = '6b1e9f2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b';
const stamp = '2026-12-07T10:00:00.000Z';

const secret: Secret = {
  name: 'fastmail-caldav',
  kind: 'password',
  handle: 'secret://fastmail-caldav',
  allowedHosts: ['caldav.fastmail.com'],
  integrations: ['fastmail-calendar'],
  createdAt: stamp,
  rotatedAt: null,
  lastUsedAt: stamp,
  revokedAt: null,
  needsReconnect: false,
};

type RecordedCall = { url: string; method: string; body: unknown };

function json(status: number, payload: unknown): Response {
  return new Response(payload === undefined ? null : JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fakeClient(status: number, payload?: unknown): { client: Api; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({
      url: input,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    return json(status, payload);
  };
  const client = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
    fetchImpl,
  });
  return { client, calls };
}

test('listSecrets returns the parsed items', async () => {
  const { client, calls } = fakeClient(200, { items: [secret] });
  expect(await listSecrets(client)).toEqual([secret]);
  expect(calls).toEqual([{ url: 'http://api.test/api/v1/secrets', method: 'GET', body: null }]);
});

test('listSecrets rejects a response that breaks the contract', async () => {
  const { client } = fakeClient(200, { items: [{ ...secret, kind: 'ssh_key' }] });
  await expect(listSecrets(client)).rejects.toBeInstanceOf(ApiError);
});

test('answerSecretRequest posts the value to the request endpoint', async () => {
  const { client, calls } = fakeClient(200, { secret });
  expect(await answerSecretRequest(client, approvalId, { value: 'app-password' })).toEqual(secret);
  expect(calls).toEqual([
    {
      url: `http://api.test/api/v1/secrets/requests/${approvalId}`,
      method: 'POST',
      body: { value: 'app-password' },
    },
  ]);
});

test('answerSecretRequest surfaces a conflict', async () => {
  const { client } = fakeClient(409, {
    error: { code: 'conflict', message: 'Credential request is already answered', requestId: 'req-1' },
  });
  await expect(answerSecretRequest(client, approvalId, { value: 'x' })).rejects.toMatchObject({
    status: 409,
    code: 'conflict',
  });
});

test('updateSecret puts the change and returns the secret', async () => {
  const { client, calls } = fakeClient(200, { secret: { ...secret, allowedHosts: ['dav.fastmail.com'] } });
  const updated = await updateSecret(client, 'fastmail-caldav', { allowedHosts: ['dav.fastmail.com'] });
  expect(updated.allowedHosts).toEqual(['dav.fastmail.com']);
  expect(calls).toEqual([
    {
      url: 'http://api.test/api/v1/secrets/fastmail-caldav',
      method: 'PUT',
      body: { allowedHosts: ['dav.fastmail.com'] },
    },
  ]);
});

test('revokeSecret deletes by name', async () => {
  const { client, calls } = fakeClient(204);
  await revokeSecret(client, 'fastmail-caldav');
  expect(calls).toEqual([{ url: 'http://api.test/api/v1/secrets/fastmail-caldav', method: 'DELETE', body: null }]);
});

test('startOAuth posts the approval and returns the provider url', async () => {
  const { client, calls } = fakeClient(200, { url: 'https://auth.example.com/authorize?state=abc' });
  expect(await startOAuth(client, approvalId)).toBe('https://auth.example.com/authorize?state=abc');
  expect(calls).toEqual([
    { url: 'http://api.test/api/v1/oauth/start', method: 'POST', body: { approval: approvalId } },
  ]);
});

function recordingOpeners(flags: { browserTab: boolean; desktop: boolean }): {
  openers: OAuthOpeners;
  opened: string[];
} {
  const opened: string[] = [];
  const record =
    (via: string) =>
    async (url: string): Promise<void> => {
      opened.push(`${via} ${url}`);
    };
  return {
    opened,
    openers: {
      ...flags,
      openTab: record('tab'),
      openExternal: record('external'),
      openAuthSession: record('session'),
    },
  };
}

const startUrl = 'https://hector.test/api/v1/oauth/start?start=tok';

const launchCases: Record<
  string,
  { flags: { browserTab: boolean; desktop: boolean }; posts: boolean; opened: string }
> = {
  'a browser tab follows the session redirect': {
    flags: { browserTab: true, desktop: false },
    posts: false,
    opened: `tab https://hector.test/api/v1/oauth/start?approval=${approvalId}`,
  },
  'the desktop shell opens the one-time start URL in the system browser': {
    flags: { browserTab: true, desktop: true },
    posts: true,
    opened: `external ${startUrl}`,
  },
  'native apps start OAuth in an auth session': {
    flags: { browserTab: false, desktop: false },
    posts: true,
    opened: `session ${startUrl}`,
  },
};

for (const [name, tc] of Object.entries(launchCases)) {
  test(`launchOAuth: ${name}`, async () => {
    const { client, calls } = fakeClient(200, { url: startUrl });
    const { openers, opened } = recordingOpeners(tc.flags);
    await launchOAuth(client, approvalId, 'https://hector.test', openers);
    expect(opened).toEqual([tc.opened]);
    expect(calls.length).toBe(tc.posts ? 1 : 0);
  });
}

test('oauthStartPath targets the session redirect', () => {
  expect(oauthStartPath(approvalId)).toBe(`/api/v1/oauth/start?approval=${approvalId}`);
});

test('valueFields describes the inputs per kind', () => {
  const fields = [
    { name: 'username', label: 'Username', secret: false },
    { name: 'token', label: 'Token', secret: true },
  ];
  expect(valueFields('password')).toEqual([{ name: 'value', label: 'Password', secret: true }]);
  expect(valueFields('api_key')).toEqual([{ name: 'value', label: 'API key', secret: true }]);
  expect(valueFields('fields', fields)).toEqual(fields);
  expect(valueFields('oauth')).toEqual([]);
});

const answerCases: Record<
  string,
  { request: Parameters<typeof answerBody>[0]; values: Record<string, string>; want: AnswerSecretRequest | null }
> = {
  'password maps to value': {
    request: { kind: 'password' },
    values: { value: 'hunter22' },
    want: { value: 'hunter22' },
  },
  'api key keeps surrounding spaces': {
    request: { kind: 'api_key' },
    values: { value: ' k ' },
    want: { value: ' k ' },
  },
  'blank password is incomplete': { request: { kind: 'password' }, values: { value: '   ' }, want: null },
  'fields map by name': {
    request: {
      kind: 'fields',
      fields: [
        { name: 'username', label: 'Username', secret: false },
        { name: 'token', label: 'Token', secret: true },
      ],
    },
    values: { username: 'me@example.com', token: 't0k', stray: 'ignored' },
    want: { fields: { username: 'me@example.com', token: 't0k' } },
  },
  'missing field is incomplete': {
    request: { kind: 'fields', fields: [{ name: 'token', label: 'Token', secret: true }] },
    values: {},
    want: null,
  },
  'oauth has no body': { request: { kind: 'oauth' }, values: { value: 'x' }, want: null },
};

for (const [name, tc] of Object.entries(answerCases)) {
  test(`answerBody: ${name}`, () => {
    expect(answerBody(tc.request, tc.values)).toEqual(tc.want);
  });
}

test('parseHosts splits, lowercases, dedupes and flags invalid hosts', () => {
  expect(parseHosts('CalDAV.fastmail.com, caldav.fastmail.com\n*.example.org localhost 10.0.0.1')).toEqual({
    hosts: ['caldav.fastmail.com', '*.example.org'],
    invalid: ['localhost', '10.0.0.1'],
  });
});

const rotateCases: Record<string, { kind: Secret['kind']; value: string; hosts: string; want: RotateResult }> = {
  'new value only': {
    kind: 'password',
    value: 'next',
    hosts: 'caldav.fastmail.com',
    want: { body: { value: 'next' } },
  },
  'hosts only': {
    kind: 'password',
    value: '',
    hosts: 'caldav.fastmail.com dav.fastmail.com',
    want: { body: { allowedHosts: ['caldav.fastmail.com', 'dav.fastmail.com'] } },
  },
  'oauth ignores a value': {
    kind: 'oauth',
    value: 'ignored',
    hosts: 'api.example.com',
    want: { body: { allowedHosts: ['api.example.com'] } },
  },
  'no change': { kind: 'password', value: ' ', hosts: 'caldav.fastmail.com', want: { error: 'Nothing to change.' } },
  'invalid host': {
    kind: 'password',
    value: 'x',
    hosts: 'localhost',
    want: { error: 'Not a public hostname: localhost' },
  },
  'no hosts': { kind: 'api_key', value: 'x', hosts: '  ', want: { error: 'Add at least one host.' } },
};

for (const [name, tc] of Object.entries(rotateCases)) {
  test(`rotateBody: ${name}`, () => {
    expect(rotateBody({ kind: tc.kind, allowedHosts: ['caldav.fastmail.com'] }, tc.value, tc.hosts)).toEqual(tc.want);
  });
}

test('lastUsedText reads relative to now', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  expect(lastUsedText(null, now)).toBe('never used');
  expect(lastUsedText('2026-12-07T11:59:30.000Z', now)).toBe('used just now');
  expect(lastUsedText('2026-12-07T11:15:00.000Z', now)).toBe('used 45 min ago');
  expect(lastUsedText('2026-12-07T09:00:00.000Z', now)).toBe('used 3 h ago');
  expect(lastUsedText('2026-12-04T12:00:00.000Z', now)).toBe('used 3 d ago');
  expect(lastUsedText('2026-09-01T12:00:00.000Z', now)).toBe('used Sep 1');
});

test('secretKindLabel and splitSecrets', () => {
  expect(secretKindLabel('api_key')).toBe('api key');
  const revoked = { ...secret, name: 'old', revokedAt: stamp };
  expect(splitSecrets([secret, revoked])).toEqual({ active: [secret], revoked: [revoked] });
});

test('secretRequestOf reads only well-formed secret approvals', () => {
  const payload: SecretRequest = {
    name: 'fastmail-caldav',
    kind: 'password',
    purpose: 'Fastmail app password for calendar',
    allowedHosts: ['caldav.fastmail.com'],
  };
  expect(secretRequestOf({ kind: 'secret', payload })).toEqual(payload);
  expect(secretRequestOf({ kind: 'tool', payload })).toBeNull();
  expect(secretRequestOf({ kind: 'secret', payload: { ...payload, allowedHosts: [] } })).toBeNull();
  expect(secretRequestOf({ kind: 'secret', payload: null })).toBeNull();
});
