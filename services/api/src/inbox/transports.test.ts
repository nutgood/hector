import { expect, test } from 'bun:test';
import type { ExpoPushMessage, ExpoPushTicket } from 'expo-server-sdk';
import { generateVAPIDKeys } from 'web-push';
import type { HostResolver } from '../web';
import { type PushMessage, type PushResult, type PushTarget, pushMessage } from './push';
import { createExpoTransport, createWebPushTransport, expoTicketResult, webPushStatusResult } from './transports';

const ITEM_ID = '0b9a4f4e-7d3c-4a51-9a7f-2f0e3c1d5b6a';
const EXPO_TOKEN = 'ExponentPushToken[abcdefghijklmnop]';
const publicResolver: HostResolver = async () => [{ address: '93.184.216.34', family: 4 }];
const privateResolver: HostResolver = async () => [{ address: '10.0.0.5', family: 4 }];

function webPushTarget(): PushTarget {
  const keys = generateVAPIDKeys();
  return {
    id: 'target-web',
    kind: 'webpush',
    subscription: {
      endpoint: 'https://push.example.com/send/abc',
      keys: { p256dh: keys.publicKey, auth: Buffer.alloc(16, 3).toString('base64url') },
    },
  };
}

const messageCases: Record<string, { priority: 'blocker' | 'timely' | 'normal'; body: PushMessage['body'] }> = {
  'a blocker says it needs you': { priority: 'blocker', body: 'Needs you' },
  'a timely item says new in your inbox': { priority: 'timely', body: 'New in your inbox' },
  'a normal item says new in your inbox': { priority: 'normal', body: 'New in your inbox' },
};

for (const [name, tc] of Object.entries(messageCases)) {
  test(`push message ${name} and carries only the item id`, () => {
    expect(pushMessage(ITEM_ID, tc.priority)).toEqual({ title: 'Hector', body: tc.body, data: { itemId: ITEM_ID } });
  });
}

const ticketCases: Record<string, { ticket: ExpoPushTicket | undefined; expected: PushResult }> = {
  'an ok ticket is sent': { ticket: { status: 'ok', id: 'r1' }, expected: 'sent' },
  'DeviceNotRegistered is gone': {
    ticket: { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } },
    expected: 'gone',
  },
  'a rate limit is a failure': {
    ticket: { status: 'error', message: 'slow down', details: { error: 'MessageRateExceeded' } },
    expected: 'failed',
  },
  'a missing ticket is a failure': { ticket: undefined, expected: 'failed' },
};

for (const [name, tc] of Object.entries(ticketCases)) {
  test(`expo ticket: ${name}`, () => {
    expect(expoTicketResult(tc.ticket)).toBe(tc.expected);
  });
}

const statusCases: Record<string, { status: number; expected: PushResult }> = {
  '201 is sent': { status: 201, expected: 'sent' },
  '404 is gone': { status: 404, expected: 'gone' },
  '410 is gone': { status: 410, expected: 'gone' },
  '429 is a failure': { status: 429, expected: 'failed' },
  '500 is a failure': { status: 500, expected: 'failed' },
};

for (const [name, tc] of Object.entries(statusCases)) {
  test(`web push status ${name}`, () => {
    expect(webPushStatusResult(tc.status)).toBe(tc.expected);
  });
}

test('expo transport sends only the content-free message', async () => {
  const sent: ExpoPushMessage[][] = [];
  const transport = createExpoTransport({
    async sendPushNotificationsAsync(messages) {
      sent.push(messages);
      return [{ status: 'ok', id: 'r1' }];
    },
  });
  const result = await transport.send({ id: 't1', kind: 'expo', token: EXPO_TOKEN }, pushMessage(ITEM_ID, 'blocker'));
  expect(result).toBe('sent');
  expect(sent).toEqual([
    [{ to: EXPO_TOKEN, title: 'Hector', body: 'Needs you', data: { itemId: ITEM_ID }, priority: 'high' }],
  ]);
});

test('expo transport treats a malformed token as gone without sending', async () => {
  let calls = 0;
  const transport = createExpoTransport({
    async sendPushNotificationsAsync() {
      calls += 1;
      return [];
    },
  });
  const result = await transport.send({ id: 't1', kind: 'expo', token: 'nope' }, pushMessage(ITEM_ID, 'normal'));
  expect(result).toBe('gone');
  expect(calls).toBe(0);
});

test('web push transport sends an encrypted, signed request', async () => {
  const vapid = { ...generateVAPIDKeys(), subject: 'https://hector.test' };
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init });
    return new Response(null, { status: 201 });
  }) as typeof fetch;
  const transport = createWebPushTransport(vapid, { fetch: fakeFetch, resolver: publicResolver });
  expect(await transport.send(webPushTarget(), pushMessage(ITEM_ID, 'normal'))).toBe('sent');
  const request = requests[0];
  expect(request?.url).toBe('https://push.example.com/send/abc');
  const headers = new Headers(request?.init?.headers);
  expect(headers.get('content-encoding')).toBe('aes128gcm');
  expect(headers.get('authorization')).toStartWith('vapid t=');
  const body = request?.init?.body;
  expect(body instanceof Uint8Array).toBe(true);
  expect(new TextDecoder().decode(body as Uint8Array)).not.toContain(ITEM_ID);
});

const webGoneCases: Record<string, { status: number; resolver: HostResolver; expected: PushResult; calls: number }> = {
  'a 410 response is gone': { status: 410, resolver: publicResolver, expected: 'gone', calls: 1 },
  'a 404 response is gone': { status: 404, resolver: publicResolver, expected: 'gone', calls: 1 },
  'a 503 response is a failure': { status: 503, resolver: publicResolver, expected: 'failed', calls: 1 },
  'a private endpoint is gone without a request': {
    status: 201,
    resolver: privateResolver,
    expected: 'gone',
    calls: 0,
  },
};

for (const [name, tc] of Object.entries(webGoneCases)) {
  test(`web push transport: ${name}`, async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls += 1;
      return new Response(null, { status: tc.status });
    }) as unknown as typeof fetch;
    const transport = createWebPushTransport(
      { ...generateVAPIDKeys(), subject: 'mailto:ops@hector.test' },
      { fetch: fakeFetch, resolver: tc.resolver },
    );
    expect(await transport.send(webPushTarget(), pushMessage(ITEM_ID, 'blocker'))).toBe(tc.expected);
    expect(calls).toBe(tc.calls);
  });
}
