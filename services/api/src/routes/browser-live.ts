import { HttpError } from '@hector/core';
import { BrowserCapability, BrowserLiveClientMessage, type BrowserLiveServerMessage, IdParam } from '@hector/protocol';
import { type Context, Hono } from 'hono';
import type { UpgradeWebSocket, WSContext, WSEvents } from 'hono/ws';
import { authenticateRequest } from '../auth/require-session';
import { findAccessSession } from '../auth/store';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { defineRoutes } from '../openapi/route-spec';
import { BrokerError } from '../runners/broker-client';
import { findUsableRunner } from '../tools/runner-access';
import { MAX_WS_MESSAGE_BYTES } from './ws';

const LIVE_PATH = '/api/v1/runners/:id/browser/live';
const DEFAULT_REVALIDATE_MS = 60_000;
const MAX_QUEUED_INPUTS = 16;
// Each live view holds one of the runner's in-flight request slots for as long as it is open.
export const MAX_LIVE_VIEWS = 2;
// A 'failed' close carries the runner or broker error code (e.g. browser_not_running) as its reason.
export const BrowserLiveClose = {
  ended: 1000,
  badMessage: 4400,
  sessionExpired: 4401,
  tooManyViews: 4429,
  failed: 4502,
} as const;

export interface BrowserLiveRouteOptions {
  upgradeWebSocket: UpgradeWebSocket;
  revalidateMs?: number;
}

export const browserLiveRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: LIVE_PATH,
    operationId: 'openBrowserLive',
    summary:
      "Watch and drive the caller's browser profile on a runner (WebSocket: BrowserLiveServerMessage out, BrowserLiveClientMessage in)",
    tag: 'runners',
    auth: 'session',
    request: { params: IdParam },
    responses: { 200: { description: 'WebSocket upgrade (101 Switching Protocols)' } },
    errors: [401, 403, 404, 409, 426],
  },
]);

interface LiveSession {
  auth: AuthContext;
  tokenHash: Uint8Array;
  runnerId: string;
}

interface LiveSlots {
  claim(key: string): boolean;
  release(key: string): void;
}

function createLiveSlots(limit: number): LiveSlots {
  const open = new Map<string, number>();
  return {
    claim(key) {
      const count = open.get(key) ?? 0;
      if (count >= limit) return false;
      open.set(key, count + 1);
      return true;
    },
    release(key) {
      const count = (open.get(key) ?? 0) - 1;
      if (count > 0) open.set(key, count);
      else open.delete(key);
    },
  };
}

function errorCode(err: unknown): string {
  return err instanceof BrokerError ? err.code : 'internal';
}

function requireUpgrade(c: Context<AppEnv>): void {
  const upgrade = c.req.header('Upgrade');
  if (upgrade === undefined || upgrade.toLowerCase() !== 'websocket') {
    throw new HttpError(426, 'bad_request', 'WebSocket upgrade required');
  }
}

function parseClientMessage(data: unknown): BrowserLiveClientMessage | undefined {
  if (typeof data !== 'string' || data.length > MAX_WS_MESSAGE_BYTES) return undefined;
  try {
    const parsed = BrowserLiveClientMessage.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

async function stillAllowed(deps: Deps, session: LiveSession): Promise<boolean> {
  try {
    const lookup = await findAccessSession(deps.db.auth, session.tokenHash, deps.clock.now());
    if (lookup.status !== 'valid') return false;
    const runner = await findUsableRunner(deps, session.auth, session.runnerId);
    return runner?.capabilities.includes(BrowserCapability.value) === true;
  } catch (err) {
    deps.logger.warn({ err, userId: session.auth.userId }, 'browser live revalidation failed');
    return false;
  }
}

function liveEvents(deps: Deps, session: LiveSession, slots: LiveSlots, revalidateMs: number): WSEvents {
  const { runnerId } = session;
  const userId = session.auth.userId;
  const slotKey = `${userId}:${runnerId}`;
  const controller = new AbortController();
  let socket: WSContext | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  let holdsSlot = false;
  let queued = 0;
  let inputs = Promise.resolve();

  const finish = (): void => {
    closed = true;
    clearInterval(timer);
    controller.abort();
    if (holdsSlot) slots.release(slotKey);
    holdsSlot = false;
  };
  const close = (code: number, reason: string): void => {
    if (closed) return;
    finish();
    try {
      socket?.close(code, reason);
    } catch (err) {
      deps.logger.warn({ err, userId, runnerId }, 'browser live close failed');
    }
  };
  const send = (message: BrowserLiveServerMessage): void => {
    if (closed) return;
    try {
      socket?.send(JSON.stringify(message));
    } catch (err) {
      deps.logger.warn({ err, userId, runnerId }, 'browser live send failed');
      close(BrowserLiveClose.failed, 'send_failed');
    }
  };

  async function forward(message: BrowserLiveClientMessage): Promise<void> {
    if (closed) return;
    try {
      const result = await deps.broker.rpc(
        runnerId,
        { type: 'browser.input', userId, event: message.event },
        { signal: controller.signal },
      );
      if (!result.ok) send({ type: 'input-error', code: result.error.code });
    } catch (err) {
      if (!closed) send({ type: 'input-error', code: errorCode(err) });
    }
  }

  function stream(): void {
    deps.broker
      .rpc(
        runnerId,
        { type: 'browser.live', userId },
        {
          signal: controller.signal,
          onChunk: (chunk) => {
            if (chunk.stream === 'frame' && chunk.meta !== undefined)
              send({ type: 'frame', data: chunk.data, ...chunk.meta });
          },
        },
      )
      .then(
        (result) => {
          if (result.ok) close(BrowserLiveClose.ended, 'ended');
          else close(BrowserLiveClose.failed, result.error.code);
        },
        (err: unknown) => close(BrowserLiveClose.failed, errorCode(err)),
      );
  }

  return {
    onOpen(_event, ws) {
      socket = ws;
      holdsSlot = slots.claim(slotKey);
      if (!holdsSlot) {
        close(BrowserLiveClose.tooManyViews, 'too_many_live_views');
        return;
      }
      stream();
      timer = setInterval(() => {
        void stillAllowed(deps, session).then((allowed) => {
          if (!allowed) close(BrowserLiveClose.sessionExpired, 'session_expired');
        });
      }, revalidateMs);
    },
    onMessage(event) {
      const message = parseClientMessage(event.data);
      if (message === undefined) {
        close(BrowserLiveClose.badMessage, 'bad_message');
        return;
      }
      if (queued >= MAX_QUEUED_INPUTS) {
        send({ type: 'input-error', code: 'busy' });
        return;
      }
      queued += 1;
      inputs = inputs
        .then(() => forward(message))
        .finally(() => {
          queued -= 1;
        });
    },
    onClose() {
      finish();
    },
    onError(event) {
      deps.logger.warn({ err: event, userId, runnerId }, 'browser live socket error');
    },
  };
}

export function browserLiveRoutes(deps: Deps, opts?: BrowserLiveRouteOptions): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const slots = createLiveSlots(MAX_LIVE_VIEWS);
  routes.get(LIVE_PATH, async (c) => {
    requireUpgrade(c);
    const request = await authenticateRequest(deps, c);
    if (request.auth.via === 'cookie' && c.req.header('Origin') !== deps.config.publicOrigin) {
      throw new HttpError(403, 'csrf_failed', 'WebSocket cookie auth requires a matching Origin');
    }
    const { id } = IdParam.parse(c.req.param());
    const runner = await findUsableRunner(deps, request.auth, id);
    if (runner === null) throw new HttpError(404, 'not_found', 'Runner not found');
    if (!runner.capabilities.includes(BrowserCapability.value)) {
      throw new HttpError(409, 'conflict', 'Runner has no browser');
    }
    if (opts === undefined) throw new HttpError(426, 'bad_request', 'WebSocket upgrade required');
    const session: LiveSession = { auth: request.auth, tokenHash: request.tokenHash, runnerId: id };
    return opts.upgradeWebSocket(c, liveEvents(deps, session, slots, opts.revalidateMs ?? DEFAULT_REVALIDATE_MS));
  });
  return routes;
}
