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

const LIVE_PAGE = `<!doctype html>
<html>
  <head><title>Hector live page</title></head>
  <body style="margin:0;height:4000px">
    <button id="press" style="position:fixed;left:0;top:0;width:200px;height:80px"
      onclick="document.getElementById('out').textContent = 'live click landed'">Press</button>
    <input id="name" style="position:fixed;left:0;top:100px;width:300px;height:40px"
      oninput="document.getElementById('echo').textContent = 'typed ' + this.value">
    <p id="out" style="position:fixed;left:0;top:160px"></p>
    <p id="echo" style="position:fixed;left:0;top:200px"></p>
    <p id="pos" style="position:fixed;left:0;top:240px"></p>
    <script>addEventListener('scroll', () => { document.getElementById('pos').textContent = 'scrolled ' + scrollY; });</script>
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
  origin: string;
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
      if (url.pathname === '/live') return html(LIVE_PAGE);
      if (url.pathname === '/whoami') return html(`<title>whoami</title><p>cookie is ${cookieValue(request)}</p>`);
      return html(PAGE);
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    origin,
    url: (path = '/') => `${origin}${path}`,
    stop: () => server.stop(true),
  };
}

export async function ensureChromium(): Promise<void> {
  await installBrowser({ exec: defaultExec, print: () => undefined });
}
