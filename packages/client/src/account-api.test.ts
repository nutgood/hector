import { afterEach, expect, test } from 'bun:test';
import type { Device } from '@hector/protocol';
import {
  activeDevices,
  deviceClientLabel,
  listDevices,
  regenerateRecoveryCodes,
  renamePasskey,
  revokeOtherDevices,
  updateDisplayName,
} from './account-api';
import { createApi } from './api';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

type Call = { url: string; method: string; body: string | null };

function useFetch(respond: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: URL | Request | string, init?: RequestInit) => {
    const call = { url: String(input), method: init?.method ?? 'GET', body: init?.body ? String(init.body) : null };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return calls;
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

const api = () =>
  createApi({ baseUrl: 'http://h.test', mode: 'web', tokenStore: { load: async () => null, save: async () => {} } });

function device(id: string, overrides: Partial<Device> = {}): Device {
  return {
    id,
    name: `device ${id.slice(0, 1)}`,
    client: 'web',
    userAgent: 'test',
    createdAt: '2026-12-01T10:00:00.000Z',
    lastSeenAt: '2026-12-01T10:00:00.000Z',
    lastSeenIp: '127.0.0.1',
    expiresAt: '2027-01-01T10:00:00.000Z',
    revokedAt: null,
    revokedReason: null,
    current: false,
    ...overrides,
  };
}

const a = '0e9b2c4c-6f5d-4c0e-8c33-3f0f1c2b0a01';
const b = '1e9b2c4c-6f5d-4c0e-8c33-3f0f1c2b0a02';
const c = '2e9b2c4c-6f5d-4c0e-8c33-3f0f1c2b0a03';
const d = '3e9b2c4c-6f5d-4c0e-8c33-3f0f1c2b0a04';

test('activeDevices drops revoked ones and puts this device first, then most recent', () => {
  const list = [
    device(a, { lastSeenAt: '2026-12-02T10:00:00.000Z' }),
    device(b, { current: true }),
    device(c, { revokedAt: '2026-12-03T10:00:00.000Z' }),
    device(d, { lastSeenAt: '2026-12-04T10:00:00.000Z' }),
  ];
  expect(activeDevices(list).map((item) => item.id)).toEqual([b, d, a]);
});

test('revokeOtherDevices revokes every active device but this one', async () => {
  const calls = useFetch(() => new Response(null, { status: 204 }));
  const count = await revokeOtherDevices(api(), [
    device(a),
    device(b, { current: true }),
    device(c, { revokedAt: '2026-12-03T10:00:00.000Z' }),
  ]);
  expect(count).toBe(1);
  expect(calls).toEqual([{ url: `http://h.test/api/v1/me/devices/${a}`, method: 'DELETE', body: null }]);
});

test('listDevices, updateDisplayName and renamePasskey hit the documented routes', async () => {
  const user = {
    id: a,
    displayName: 'Ada',
    email: null,
    role: 'admin',
    status: 'active',
    createdAt: '2026-12-01T10:00:00.000Z',
  };
  const passkey = {
    id: b,
    name: 'Laptop',
    deviceType: 'multiDevice',
    backedUp: true,
    transports: [],
    createdAt: '2026-12-01T10:00:00.000Z',
    lastUsedAt: null,
  };
  const calls = useFetch((call) => {
    if (call.url.endsWith('/me/devices')) return json({ items: [device(a)] });
    if (call.url.endsWith('/me')) return json({ user });
    return json({ passkey });
  });
  expect((await listDevices(api())).length).toBe(1);
  expect((await updateDisplayName(api(), 'Ada')).displayName).toBe('Ada');
  expect((await renamePasskey(api(), b, 'Laptop')).name).toBe('Laptop');
  expect(calls.map((call) => `${call.method} ${call.url.replace('http://h.test/api/v1', '')} ${call.body}`)).toEqual([
    'GET /me/devices null',
    'PATCH /me {"displayName":"Ada"}',
    `PATCH /me/passkeys/${b} {"name":"Laptop"}`,
  ]);
});

test('regenerateRecoveryCodes returns the ten codes', async () => {
  const codes = Array.from({ length: 10 }, (_, index) => `code-${index}-abcdefghijklmnop`);
  useFetch(() => json({ recoveryCodes: codes }));
  expect(await regenerateRecoveryCodes(api())).toEqual(codes);
});

test('deviceClientLabel names each client kind', () => {
  expect([deviceClientLabel('web'), deviceClientLabel('native'), deviceClientLabel('cli')]).toEqual([
    'Browser',
    'App',
    'Command line',
  ]);
});
