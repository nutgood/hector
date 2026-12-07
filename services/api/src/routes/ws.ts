import { HttpError } from '@hector/core';
import { Hono } from 'hono';
import type { UpgradeWebSocket, WSEvents } from 'hono/ws';
import { z } from 'zod';
import { authenticateRequest } from '../auth/require-session';
import { findAccessSession } from '../auth/store';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import { defineRoutes } from '../openapi/route-spec';
import type { createWsHub, LiveWsHub, WsConnection, WsSession } from '../ws/hub';

export const MAX_WS_MESSAGE_BYTES = 65_536;
const CLOSE_MESSAGE_TOO_BIG = 1009;
const CLOSE_BAD_MESSAGE = 4400;
const CLOSE_SESSION_EXPIRED = 4401;
const DEFAULT_REVALIDATE_MS = 60_000;

export interface WsRouteOptions {
  upgradeWebSocket: UpgradeWebSocket;
  hub: ReturnType<typeof createWsHub>;
  revalidateMs?: number;
}

export const wsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/ws',
    operationId: 'openWebSocket',
    summary: 'Open the realtime WebSocket session',
    tag: 'realtime',
    auth: 'session',
    responses: { 200: { description: 'WebSocket upgrade (101 Switching Protocols)' } },
    errors: [401, 403, 426],
  },
]);

const pingMessage = z.strictObject({ type: z.literal('ping') });

function isPingPayload(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  return pingMessage.safeParse(parsed).success;
}

function safeClose(
  deps: Deps,
  session: WsSession,
  ws: { close(code?: number, reason?: string): void },
  code: number,
  reason: string,
): void {
  try {
    ws.close(code, reason);
  } catch (err) {
    deps.logger.warn({ err, userId: session.userId }, 'websocket close failed');
  }
}

async function revalidateConnection(deps: Deps, session: WsSession, connection: WsConnection): Promise<void> {
  try {
    const lookup = await findAccessSession(deps.db.auth, session.tokenHash, deps.clock.now());
    if (lookup.status === 'valid') {
      return;
    }
  } catch (err) {
    deps.logger.warn({ err, userId: session.userId }, 'websocket revalidation failed');
  }
  connection.close(CLOSE_SESSION_EXPIRED, 'session_expired');
}

function connectionEvents(deps: Deps, hub: LiveWsHub, revalidateMs: number, session: WsSession): WSEvents {
  let connection: WsConnection | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  const stopTimer = (): void => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  return {
    onOpen(_event, ws) {
      connection = {
        session,
        close(code, reason) {
          if (closed) {
            return;
          }
          closed = true;
          stopTimer();
          safeClose(deps, session, ws, code, reason);
        },
        send(data) {
          if (!closed) {
            try {
              ws.send(data);
            } catch (err) {
              closed = true;
              stopTimer();
              deps.logger.warn({ err, userId: session.userId }, 'websocket send failed');
            }
          }
        },
      };
      hub.add(connection);
      connection.send(JSON.stringify({ type: 'hello', userId: session.userId, deviceId: session.deviceId }));
      timer = setInterval(() => {
        if (connection !== undefined) {
          void revalidateConnection(deps, session, connection);
        }
      }, revalidateMs);
    },
    onMessage(event) {
      if (connection === undefined) {
        return;
      }
      const data = event.data;
      if (typeof data !== 'string') {
        connection.close(CLOSE_BAD_MESSAGE, 'bad_message');
        return;
      }
      if (data.length > MAX_WS_MESSAGE_BYTES) {
        connection.close(CLOSE_MESSAGE_TOO_BIG, 'message_too_big');
        return;
      }
      if (!isPingPayload(data)) {
        connection.close(CLOSE_BAD_MESSAGE, 'bad_message');
        return;
      }
      connection.send(JSON.stringify({ type: 'pong' }));
    },
    onClose() {
      closed = true;
      stopTimer();
      if (connection !== undefined) {
        hub.remove(connection);
      }
    },
    onError(event) {
      deps.logger.warn({ err: event, userId: session.userId }, 'websocket handler error');
    },
  };
}

export function wsRoutes(deps: Deps, opts: WsRouteOptions): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const revalidateMs = opts.revalidateMs ?? DEFAULT_REVALIDATE_MS;

  routes.get('/api/v1/ws', async (c) => {
    const upgrade = c.req.header('Upgrade');
    if (upgrade === undefined || upgrade.toLowerCase() !== 'websocket') {
      throw new HttpError(426, 'bad_request', 'WebSocket upgrade required');
    }
    const request = await authenticateRequest(deps, c);
    if (request.auth.via === 'cookie' && c.req.header('Origin') !== deps.config.publicOrigin) {
      throw new HttpError(403, 'csrf_failed', 'WebSocket cookie auth requires a matching Origin');
    }
    const session: WsSession = {
      userId: request.auth.userId,
      deviceId: request.auth.deviceId,
      tokenHash: request.tokenHash,
      via: request.auth.via,
    };
    try {
      return await opts.upgradeWebSocket(c, connectionEvents(deps, opts.hub, revalidateMs, session));
    } catch (err) {
      deps.logger.warn({ err, userId: session.userId }, 'websocket upgrade failed');
      throw new HttpError(426, 'bad_request', 'WebSocket upgrade required');
    }
  });

  return routes;
}

export function wsUpgradeRequiredRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get('/api/v1/ws', () => {
    throw new HttpError(426, 'bad_request', 'WebSocket upgrade required');
  });
  return routes;
}
