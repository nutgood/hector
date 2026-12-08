import { randomUUID } from 'node:crypto';
import type { Logger } from '@hector/core';
import type { Notifications } from '@hector/db';
import { z } from 'zod';
import type { LiveWsHub, WsHub } from './hub';

export const WS_CHANNEL = 'hector_ws';
// Postgres rejects a NOTIFY payload of 8000 bytes or more.
const MAX_NOTIFY_BYTES = 7999;

const Envelope = z.object({ origin: z.string(), userId: z.uuid(), frame: z.unknown() });

export interface WsFanout extends WsHub {
  start(): Promise<void>;
}

export interface WsFanoutOptions {
  hub: LiveWsHub;
  notifications: Pick<Notifications, 'notify' | 'listen'>;
  logger: Logger;
  origin?: string;
}

function parseEnvelope(payload: string): z.infer<typeof Envelope> | null {
  try {
    const parsed = Envelope.safeParse(JSON.parse(payload));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function createWsFanout({ hub, notifications, logger, origin = randomUUID() }: WsFanoutOptions): WsFanout {
  function deliverRemote(payload: string): void {
    const envelope = parseEnvelope(payload);
    if (envelope === null) {
      logger.warn('ignored a malformed websocket fan-out payload');
      return;
    }
    if (envelope.origin !== origin) hub.sendToUser(envelope.userId, envelope.frame);
  }

  return {
    size: () => hub.size(),
    closeAll: (code, reason) => hub.closeAll(code, reason),
    start: () => notifications.listen(WS_CHANNEL, deliverRemote),
    sendToUser(userId, frame) {
      hub.sendToUser(userId, frame);
      const payload = JSON.stringify({ origin, userId, frame });
      const bytes = Buffer.byteLength(payload);
      if (bytes > MAX_NOTIFY_BYTES) {
        logger.warn({ userId, bytes }, 'websocket frame too large to fan out; sent to this pod only');
        return;
      }
      notifications.notify(WS_CHANNEL, payload).catch((err: unknown) => {
        logger.error({ err, userId }, 'websocket fan-out notify failed');
      });
    },
  };
}
