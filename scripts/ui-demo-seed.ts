import { SoftAuthenticator } from '../packages/testkit/src/index';

const base = process.env.HECTOR_DEMO_URL ?? 'http://localhost:8080';
const origin = base;
const auth = new SoftAuthenticator({ origin });
const jar = new Map<string, string>();

function cookieHeader(): string {
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function call(path: string, method: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin, cookie: cookieHeader() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const [k, v] = (pair ?? '').split('=');
    if (k && v !== undefined) jar.set(k, v);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} ${res.status} ${text}`);
  return text.startsWith('{') ? JSON.parse(text) : text;
}

const inviteUrl = Bun.spawnSync(
  ['bun', 'services/api/src/main.ts', 'admin', 'invite', '--role', 'admin', '--name', 'Leca'],
  {
    env: process.env,
  },
)
  .stdout.toString()
  .trim();
const token = inviteUrl.split('#')[1] ?? '';
const opts = (await call('/api/v1/auth/invite/options', 'POST', { token })) as { challengeId: string; options: never };
const response = await auth.register(opts.options);
await call('/api/v1/auth/invite/verify', 'POST', {
  challengeId: opts.challengeId,
  token,
  response,
  device: { name: 'Demo browser', client: 'web' },
});
const provider = (await call('/api/v1/admin/providers', 'POST', {
  name: 'Local omlx (mock)',
  kind: 'openai_compatible',
  baseUrl: process.env.HECTOR_DEMO_MOCK_URL ?? 'http://127.0.0.1:18090/v1',
  apiKey: 'demo-key',
  models: ['qwen3.8-flash', 'qwen3.8-coder'],
  enabled: true,
})) as { provider?: { id: string }; id?: string };
const providerId = provider.provider?.id ?? provider.id ?? '';
await call('/api/v1/me/model-chain', 'PUT', { chain: [`${providerId}/qwen3.8-flash`, `${providerId}/qwen3.8-coder`] });
for (const prompt of [
  'What should I cook tonight with leeks and potatoes?',
  'Remind me what we decided about the garden',
]) {
  const thread = (await call('/api/v1/threads', 'POST', {})) as { thread?: { id: string }; id?: string };
  const threadId = thread.thread?.id ?? thread.id ?? '';
  await call(`/api/v1/threads/${threadId}/messages`, 'POST', { content: prompt, attachmentIds: [] });
}
console.log(JSON.stringify({ cookies: Object.fromEntries(jar) }));
