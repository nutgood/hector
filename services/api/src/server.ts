import type { Hono } from 'hono';
import type { Deps } from './deps';
import type { AppEnv } from './http/env';

export interface RunningServer {
  port: number;
  shutdown(): Promise<void>;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function startServer(deps: Deps, app: Hono<AppEnv>, opts?: { port?: number }): RunningServer {
  const server = Bun.serve({
    port: opts?.port ?? deps.config.httpPort,
    fetch: (req, srv) => app.fetch(req, { server: srv }),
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
