import type { Hono } from 'hono';
import type { BunWebSocketData, BunWebSocketHandler } from 'hono/bun';
import { createBunWebSocket } from 'hono/bun';
import type { Deps } from './deps';
import type { AppEnv } from './http/env';
import type { WsRouteOptions } from './routes/ws';
import { MAX_WS_MESSAGE_BYTES } from './routes/ws';
import { createWsHub, type LiveWsHub } from './ws/hub';

export interface RunningServer {
  port: number;
  shutdown(): Promise<void>;
}

const WS_IDLE_TIMEOUT_SEC = 120;
const CLOSE_SERVER_SHUTDOWN = 1001;

export interface WsRuntime {
  options: WsRouteOptions;
  websocket: BunWebSocketHandler<BunWebSocketData>;
}

export function createWsRuntime(opts?: { revalidateMs?: number; hub?: LiveWsHub }): WsRuntime {
  const { upgradeWebSocket, websocket } = createBunWebSocket();
  const options: WsRouteOptions = { upgradeWebSocket, hub: opts?.hub ?? createWsHub() };
  if (opts?.revalidateMs !== undefined) {
    options.revalidateMs = opts.revalidateMs;
  }
  return { options, websocket };
}

export interface StartServerOptions {
  port?: number;
  ws?: WsRuntime;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

interface StoppableServer {
  port?: number;
  stop(closeActiveConnections?: boolean): void;
}

export function startServer(deps: Deps, app: Hono<AppEnv>, opts?: StartServerOptions): RunningServer {
  const ws = opts?.ws;
  const listenPort = opts?.port ?? deps.config.httpPort;
  const fetch = (req: Request, srv: unknown): Response | Promise<Response> => app.fetch(req, { server: srv });
  const server: StoppableServer =
    ws === undefined
      ? Bun.serve({ port: listenPort, fetch })
      : Bun.serve({
          port: listenPort,
          fetch,
          websocket: {
            ...ws.websocket,
            maxPayloadLength: MAX_WS_MESSAGE_BYTES,
            idleTimeout: WS_IDLE_TIMEOUT_SEC,
          },
        });
  const port = server.port;
  if (port === undefined) {
    throw new Error('bun server has no port');
  }
  return {
    port,
    shutdown: async () => {
      deps.readiness.beginDrain();
      await delay(deps.config.shutdownDrainMs);
      if (ws !== undefined) {
        ws.options.hub.closeAll(CLOSE_SERVER_SHUTDOWN, 'server_shutdown');
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => {
          resolve('timeout');
        }, deps.config.shutdownTimeoutMs);
      });
      const outcome = await Promise.race([Promise.resolve(server.stop(false)).then(() => 'stopped' as const), timeout]);
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (outcome === 'timeout') {
        server.stop(true);
      }
    },
  };
}
