import { installBrowser } from '../browser';
import { defaultExec } from '../cli';

const PAGE = `<!doctype html>
<html>
  <head><title>Hector test page</title></head>
  <body>
    <h1>Test page</h1>
    <button id="press" onclick="document.getElementById('out').textContent = 'button was clicked'">Press</button>
    <label>Name <input id="name" oninput="document.getElementById('echo').textContent = 'typed ' + this.value"></label>
    <p id="out"></p>
    <p id="echo"></p>
  </body>
</html>`;

function html(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { headers: { 'content-type': 'text/html', ...headers } });
}

function cookieValue(request: Request): string {
  const match = /(?:^|;\s*)who=([^;]*)/.exec(request.headers.get('cookie') ?? '');
  return match?.[1] ?? 'none';
}

export interface TestSite {
  url(path?: string): string;
  stop(): void;
}

export function startTestSite(): TestSite {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/set') {
        const who = url.searchParams.get('who') ?? 'unknown';
        return html(`<title>set</title><p>cookie set to ${who}</p>`, {
          'set-cookie': `who=${who}; Path=/; Max-Age=3600`,
        });
      }
      if (url.pathname === '/whoami') return html(`<title>whoami</title><p>cookie is ${cookieValue(request)}</p>`);
      return html(PAGE);
    },
  });
  return {
    url: (path = '/') => `http://127.0.0.1:${server.port}${path}`,
    stop: () => server.stop(true),
  };
}

export async function ensureChromium(): Promise<void> {
  await installBrowser({ exec: defaultExec, print: () => undefined });
}
