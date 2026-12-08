import type { PushConfig, VapidConfig } from '@hector/core';
import { Expo, type ExpoPushMessage, type ExpoPushTicket } from 'expo-server-sdk';
import { generateRequestDetails } from 'web-push';
import { assertPublicUrl, type HostResolver, SsrfError } from '../web';
import type { PushMessage, PushResult, PushTarget, PushTransport, PushTransports } from './push';

const WEB_PUSH_TTL_SECONDS = 24 * 60 * 60;
const WEB_PUSH_TIMEOUT_MS = 10_000;
const GONE_STATUSES = new Set([404, 410]);

export interface ExpoClient {
  sendPushNotificationsAsync(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]>;
}

export function expoTicketResult(ticket: ExpoPushTicket | undefined): PushResult {
  if (ticket === undefined) return 'failed';
  if (ticket.status === 'ok') return 'sent';
  return ticket.details?.error === 'DeviceNotRegistered' ? 'gone' : 'failed';
}

export function webPushStatusResult(status: number): PushResult {
  if (status >= 200 && status < 300) return 'sent';
  return GONE_STATUSES.has(status) ? 'gone' : 'failed';
}

export function createExpoTransport(client: ExpoClient): PushTransport {
  return {
    async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
      if (target.kind !== 'expo') return 'failed';
      if (!Expo.isExpoPushToken(target.token)) return 'gone';
      const tickets = await client.sendPushNotificationsAsync([
        { to: target.token, title: message.title, body: message.body, data: message.data, priority: 'high' },
      ]);
      return expoTicketResult(tickets[0]);
    },
  };
}

export interface WebPushOptions {
  fetch?: typeof fetch;
  resolver?: HostResolver;
}

export function createWebPushTransport(vapid: VapidConfig, options: WebPushOptions = {}): PushTransport {
  const fetchImpl = options.fetch ?? fetch;
  return {
    async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
      if (target.kind !== 'webpush') return 'failed';
      const request = generateRequestDetails(target.subscription, JSON.stringify(message), {
        vapidDetails: vapid,
        TTL: WEB_PUSH_TTL_SECONDS,
        urgency: 'high',
      });
      try {
        await assertPublicUrl(request.endpoint, options.resolver);
      } catch (err) {
        if (err instanceof SsrfError) return 'gone';
        throw err;
      }
      const headers = Object.fromEntries(
        Object.entries(request.headers)
          .filter(([name]) => name.toLowerCase() !== 'content-length')
          .map(([name, value]) => [name, String(value)]),
      );
      const response = await fetchImpl(request.endpoint, {
        method: request.method,
        headers,
        body: request.body,
        redirect: 'manual',
        signal: AbortSignal.timeout(WEB_PUSH_TIMEOUT_MS),
      });
      await response.body?.cancel();
      return webPushStatusResult(response.status);
    },
  };
}

export function createPushTransports(config: PushConfig): PushTransports {
  const expo = new Expo(config.expoAccessToken === undefined ? {} : { accessToken: config.expoAccessToken });
  return {
    expo: createExpoTransport(expo),
    webpush: config.vapid === undefined ? undefined : createWebPushTransport(config.vapid),
  };
}
