import { lookup } from 'node:dns/promises';
import { connect } from 'node:tls';
import {
  AdminSettings,
  AuditEvent,
  CreateInviteResponse,
  ErrorBody,
  InboxPage,
  InviteOptionsResponse,
  InviteToken,
  InviteVerifyResponse,
  JobList,
  LoginOptionsResponse,
  LoginVerifyResponse,
  MeResponse,
  type Message,
  type Provider,
  ProviderList,
  ProviderResponse,
  PursuitDetail,
  PursuitList,
  page,
  RefreshResponse,
  RunnerList,
  StreamEvent,
  ThreadDetail,
  ThreadResponse,
  type User,
  UserList,
  UserSettings,
} from '../packages/protocol/src/index';
import { SoftAuthenticator } from '../packages/testkit/src/index';

const defaultSmokeUrl = 'https://hector.localtest.me:8443';
const smokeUrl = process.env.HECTOR_SMOKE_URL ?? defaultSmokeUrl;
const publicUrl = new URL(smokeUrl);
const publicOrigin = publicUrl.origin;
const port = Number(publicUrl.port || '443');

const AuditPage = page(AuditEvent);

interface Transport {
  origin: string;
  wsOrigin: string;
  serverName: string;
  hostHeader?: string;
  tlsHost: string;
}

let transport: Transport = {
  origin: publicOrigin,
  wsOrigin: publicOrigin.replace(/^http/, 'ws'),
  serverName: publicUrl.hostname,
  tlsHost: publicUrl.hostname,
};

class SmokeError extends Error {}

function fail(detail: string): never {
  throw new SmokeError(detail);
}

interface Schema<T> {
  parse(value: unknown): T;
}

interface Reply {
  status: number;
  headers: Headers;
  setCookies: string[];
  text: string;
}

function jsonOf(reply: Reply): unknown {
  if (reply.text === '') {
    return undefined;
  }
  try {
    return JSON.parse(reply.text) as unknown;
  } catch {
    return undefined;
  }
}

function parseBody<T>(label: string, reply: Reply, schema: Schema<T>): T {
  try {
    return schema.parse(jsonOf(reply));
  } catch (err) {
    fail(
      `${label}: response body does not match schema (${err instanceof Error ? err.message : String(err)}): ${reply.text}`,
    );
  }
}

function errorCodeOf(reply: Reply): string | undefined {
  const parsed = ErrorBody.safeParse(jsonOf(reply));
  return parsed.success ? parsed.data.error.code : undefined;
}

interface RequestOpts {
  body?: unknown;
  bearer?: string;
  origin?: string;
  cookie?: string;
}

async function api(method: string, path: string, opts: RequestOpts = {}): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (transport.hostHeader !== undefined) {
    headers.Host = transport.hostHeader;
  }
  if (opts.bearer !== undefined) {
    headers.Authorization = `Bearer ${opts.bearer}`;
  }
  if (opts.origin !== undefined) {
    headers.Origin = opts.origin;
  }
  if (opts.cookie !== undefined) {
    headers.Cookie = opts.cookie;
  }
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const res = await fetch(transport.origin + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    tls: { rejectUnauthorized: false, serverName: transport.serverName },
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, setCookies: res.headers.getSetCookie(), text };
}

function expectStatus(reply: Reply, method: string, path: string, expected: number): void {
  if (reply.status !== expected) {
    fail(`${method} ${path}: expected ${expected}, got ${reply.status} ${reply.text}`);
  }
}

function expectError(reply: Reply, method: string, path: string, status: number, code: string): void {
  if (reply.status !== status) {
    fail(`${method} ${path}: expected ${status}, got ${reply.status} ${reply.text}`);
  }
  const errorCode = errorCodeOf(reply);
  if (errorCode !== code) {
    fail(`${method} ${path}: expected error code ${code}, got ${errorCode ?? 'none'}: ${reply.text}`);
  }
}

function requireString(value: string | undefined, what: string): string {
  if (typeof value !== 'string' || value === '') {
    fail(`${what} is missing`);
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`expected a JSON object, got ${JSON.stringify(value)}`);
  }
  return value as Record<string, unknown>;
}

// Every run redeems several invites against a 10-per-hour limit, so back-to-back runs on the shared kind cluster
// would trip it; the buckets are cleared here rather than loosening the production limits.
function resetRateBuckets(): void {
  const result = kubectl([
    '-n',
    'hector',
    'exec',
    'hector-db-1',
    '-c',
    'postgres',
    '--',
    'psql',
    '-U',
    'postgres',
    '-d',
    'hector',
    '-c',
    'delete from rate_buckets',
  ]);
  if (result.code !== 0) fail(`resetting rate buckets failed: ${result.stderr.trim()}`);
}

function kubectl(args: string[]): { code: number; stdout: string; stderr: string } {
  const proc = Bun.spawnSync({
    cmd: ['kubectl', '--context', 'kind-hector', '--request-timeout=60s', ...args],
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: proc.exitCode ?? -1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

function sandboxCurl(pod: string, curlArgs: string): number {
  const result = kubectl([
    '-n',
    SANDBOX_NAMESPACE,
    'exec',
    pod,
    '--',
    'bash',
    '-c',
    `curl -s -o /dev/null --connect-timeout 3 --max-time 5 ${curlArgs}; echo "curl-exit=$?"`,
  ]);
  const match = /curl-exit=(\d+)/.exec(result.stdout);
  if (match?.[1] === undefined) {
    fail(`kubectl exec into ${pod} failed (${result.code}): ${result.stderr.trim()} ${result.stdout.trim()}`);
  }
  return Number(match[1]);
}

function cliInviteToken(): string {
  const proc = Bun.spawnSync({
    cmd: [
      'kubectl',
      '--context',
      'kind-hector',
      '--request-timeout=60s',
      '-n',
      'hector',
      'exec',
      'deploy/hector',
      '-c',
      'api',
      '--',
      '/app/hector-server',
      'admin',
      'invite',
      '--role',
      'admin',
      '--name',
      'Smoke',
    ],
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (proc.exitCode !== 0) {
    fail(`kubectl exec exited with ${proc.exitCode ?? 'signal'}: ${proc.stderr.toString().trim()}`);
  }
  const lines = proc.stdout
    .toString()
    .split('\n')
    .filter((line) => line.trim() !== '');
  if (lines.length !== 1) {
    fail(`admin invite printed ${lines.length} lines, expected exactly 1: ${proc.stdout.toString().trim()}`);
  }
  const line = (lines[0] ?? '').trim();
  let token = '';
  try {
    const url = new URL(line);
    if (url.pathname !== '/invite') {
      fail(`admin invite URL has unexpected path: ${line}`);
    }
    token = url.hash.slice(1);
  } catch {
    fail(`admin invite output is not a URL: ${line}`);
  }
  if (!InviteToken.safeParse(token).success) {
    fail(`admin invite URL fragment is not an invite token: ${line}`);
  }
  return token;
}

function peerCertificateInfo(): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({
      host: transport.tlsHost,
      port,
      servername: publicUrl.hostname,
      rejectUnauthorized: false,
    });
    socket.setTimeout(15000, () => {
      socket.destroy();
      reject(new Error(`TLS handshake with ${transport.tlsHost}:${port} timed out`));
    });
    socket.on('error', reject);
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate(true);
      socket.destroy();
      const fingerprint = typeof cert.fingerprint256 === 'string' ? cert.fingerprint256 : 'unknown';
      const subject = typeof cert.subject?.CN === 'string' ? cert.subject.CN : 'unknown';
      resolve(`sha256:${fingerprint} subject CN=${subject}`);
    });
  });
}

type CreationOptions = Parameters<SoftAuthenticator['register']>[0];
type RequestOptions = Parameters<SoftAuthenticator['authenticate']>[0];

interface Inbox {
  next: () => Promise<string>;
  opened: Promise<void>;
  finished: Promise<string>;
}

function wireSocket(ws: WebSocket): Inbox {
  const pending: string[] = [];
  const waiting: ((data: string) => void)[] = [];
  let settleOpen: () => void = () => {};
  let settleFinished: (detail: string) => void = () => {};
  const opened = new Promise<void>((resolve) => {
    settleOpen = resolve;
  });
  const finished = new Promise<string>((resolve) => {
    settleFinished = resolve;
  });
  ws.addEventListener('open', settleOpen);
  ws.addEventListener('message', (event) => {
    const data = typeof event.data === 'string' ? event.data : '';
    const waiter = waiting.shift();
    if (waiter !== undefined) {
      waiter(data);
    } else {
      pending.push(data);
    }
  });
  ws.addEventListener('error', () => settleFinished('upgrade or TLS error (server likely rejected the handshake)'));
  ws.addEventListener('close', (event) => {
    const close = event as CloseEvent;
    settleFinished(`closed with code ${close.code} reason ${close.reason || 'none'} clean=${close.wasClean}`);
  });
  return {
    next: () =>
      new Promise<string>((resolve) => {
        const queued = pending.shift();
        if (queued !== undefined) {
          resolve(queued);
        } else {
          waiting.push(resolve);
        }
      }),
    opened,
    finished,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms waiting for ${what}`)), ms);
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
}

async function websocketRoundtrip(bearer: string): Promise<void> {
  const headers: Record<string, string> = { Authorization: `Bearer ${bearer}` };
  if (transport.hostHeader !== undefined) {
    headers.Host = transport.hostHeader;
  }
  const ws = new WebSocket(`${transport.wsOrigin}/api/v1/ws`, {
    headers,
    tls: { rejectUnauthorized: false, serverName: transport.serverName },
  });
  const inbox = wireSocket(ws);
  try {
    await withTimeout(
      Promise.race([inbox.opened, inbox.finished.then((detail) => fail(`websocket never opened: ${detail}`))]),
      20000,
      'websocket open',
    );
    const hello = asRecord(JSON.parse(await withTimeout(inbox.next(), 10000, 'websocket hello')) as unknown);
    if (
      hello.type !== 'hello' ||
      hello.userId !== smokeUser?.id ||
      hello.deviceId !== nativeSession?.session.deviceId
    ) {
      fail(`websocket hello mismatch: ${JSON.stringify(hello)}`);
    }
    ws.send(JSON.stringify({ type: 'ping' }));
    const pong = asRecord(JSON.parse(await withTimeout(inbox.next(), 10000, 'websocket pong')) as unknown);
    if (pong.type !== 'pong') {
      fail(`expected pong, got ${JSON.stringify(pong)}`);
    }
    ws.close(1000, 'smoke done');
    console.log(`   websocket ${await withTimeout(inbox.finished, 10000, 'websocket close')}`);
  } finally {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.terminate();
    }
  }
}

function cookieEntry(setCookies: string[], name: string): string {
  const entry = setCookies.find((cookie) => cookie.startsWith(`${name}=`));
  if (entry === undefined) {
    fail(`no Set-Cookie for ${name}: ${JSON.stringify(setCookies)}`);
  }
  return entry;
}

function hasAttribute(setCookie: string, attribute: string): boolean {
  return setCookie.split(';').some((part) => part.trim().toLowerCase() === attribute);
}

function cookiePair(setCookie: string): string {
  return (setCookie.split(';')[0] ?? '').trim();
}

const MOCK_PROVIDER_NAME = 'Mock';
const MOCK_BASE_URL = 'http://mock-provider.hector.svc/v1';
const CONFIG_PROVIDER_NAME = 'mock-config';
const SANDBOX_NAMESPACE = 'hector-sandbox';
const CURL_CONNECT_FAILURES = new Set([7, 28]);
const SANDBOX_PAGE_PORT = 8099;
const SANDBOX_PAGE_TEXT = 'hector sandbox browser smoke';
const HTML_CSP =
  "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'";

function lastAssistant(messages: Message[]): Message {
  const assistant = messages.filter((message) => message.role === 'assistant').at(-1);
  if (assistant === undefined) {
    fail('the thread has no assistant message');
  }
  return assistant;
}

type ApprovalRequestEvent = Extract<StreamEvent, { type: 'approval-request' }>;

interface TurnOptions {
  timeoutMs?: number;
  onApproval?: (event: ApprovalRequestEvent) => Promise<void>;
}

async function streamChatTurn(
  bearer: string,
  threadId: string,
  content: string,
  opts: TurnOptions = {},
): Promise<StreamEvent[]> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${bearer}`,
    'content-type': 'application/json',
  };
  if (transport.hostHeader !== undefined) {
    headers.Host = transport.hostHeader;
  }
  const res = await fetch(`${transport.origin}/api/v1/threads/${threadId}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ content, attachmentIds: [] }),
    tls: { rejectUnauthorized: false, serverName: transport.serverName },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 60000),
  });
  if (res.status !== 200) {
    fail(`POST /api/v1/threads/${threadId}/messages: expected 200, got ${res.status} ${await res.text()}`);
  }
  const body = res.body;
  if (body === null) {
    fail('the SSE turn returned no body');
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const events: StreamEvent[] = [];
  let buffer = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done === true) {
      break;
    }
    buffer += decoder.decode(chunk.value, { stream: true });
    for (;;) {
      const boundary = buffer.indexOf('\n\n');
      if (boundary === -1) {
        break;
      }
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const line = block.split('\n').find((item) => item.startsWith('data: '));
      if (line === undefined) {
        continue;
      }
      const parsed = StreamEvent.safeParse(JSON.parse(line.slice('data: '.length)) as unknown);
      if (!parsed.success) {
        fail(`SSE data line is not a StreamEvent: ${line}`);
      }
      events.push(parsed.data);
      if (parsed.data.type === 'approval-request') {
        if (opts.onApproval === undefined) fail(`unexpected approval request: ${line}`);
        await opts.onApproval(parsed.data);
      }
      if (parsed.data.type === 'finish' || parsed.data.type === 'error') {
        await reader.cancel();
        return events;
      }
    }
  }
  return events;
}

async function pollAssistant(bearer: string, threadId: string, timeoutMs: number): Promise<Message> {
  const path = `/api/v1/threads/${threadId}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const reply = await api('GET', path, { bearer });
    expectStatus(reply, 'GET', path, 200);
    const assistant = lastAssistant(parseBody(`GET ${path}`, reply, ThreadDetail).messages);
    if (assistant.status !== 'streaming') {
      return assistant;
    }
    if (Date.now() > deadline) {
      fail(`assistant message stayed in status streaming: ${reply.text}`);
    }
    await Bun.sleep(200);
  }
}

interface SandboxThread {
  threadId: string;
  threadPath: string;
  runnerId: string;
  pod: string;
}

async function ensureMockModel(bearer: string, model: string): Promise<string> {
  const providersPath = '/api/v1/admin/providers';
  const listed = await api('GET', providersPath, { bearer });
  expectStatus(listed, 'GET', providersPath, 200);
  const provider = parseBody(`GET ${providersPath}`, listed, ProviderList).items.find(
    (item) => item.name === MOCK_PROVIDER_NAME,
  );
  if (provider === undefined) {
    fail('the mock provider is missing');
  }
  if (!provider.models.includes(model)) {
    const patched = await api('PATCH', `${providersPath}/${provider.id}`, {
      bearer,
      body: { models: [...provider.models, model] },
    });
    expectStatus(patched, 'PATCH', `${providersPath}/${provider.id}`, 200);
  }
  return `${provider.id}/${model}`;
}

async function openModelThread(bearer: string, model: string): Promise<string> {
  const modelRef = await ensureMockModel(bearer, model);
  const threadsPath = '/api/v1/threads';
  const created = await api('POST', threadsPath, { bearer, body: {} });
  expectStatus(created, 'POST', threadsPath, 201);
  const threadId = parseBody(`POST ${threadsPath}`, created, ThreadResponse).thread.id;
  const patched = await api('PATCH', `${threadsPath}/${threadId}`, { bearer, body: { model: modelRef } });
  expectStatus(patched, 'PATCH', `${threadsPath}/${threadId}`, 200);
  return threadId;
}

function toolResults(events: StreamEvent[]) {
  return events.flatMap((event) => (event.type === 'tool-result' ? [event] : []));
}

const FAKE_CALDAV_ORIGIN = 'http://fake-caldav.hector-smoke.svc:8080';
const FASTMAIL_USERNAME = 'smoke@fastmail.test';
const FASTMAIL_PASSWORD = 'smoke-app-password-2468';
const FASTMAIL_EVENT_TITLE = 'Smoke standup';
const INTEGRATION_TURN_MS = 240_000;

function integrationPod(userId: string): string {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const listed = kubectl([
      '-n',
      SANDBOX_NAMESPACE,
      'get',
      'pods',
      '-l',
      `hector.io/role=integration,hector.io/user-id=${userId}`,
      '-o',
      'jsonpath={.items[0].metadata.name}',
    ]);
    const pod = listed.stdout.trim();
    if (listed.code === 0 && pod !== '') return pod;
    if (Date.now() > deadline) fail(`no fastmail-calendar integration pod for ${userId}: ${listed.stderr.trim()}`);
    Bun.sleepSync(1000);
  }
}

const PROXY_PROBE = `
const probe = async (url) => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' });
    return res.status + ':' + (res.headers.get('x-hector-egress-error') ?? '');
  } catch (err) {
    return 'error:' + (err?.code ?? err?.name ?? 'unknown');
  }
};
console.log(JSON.stringify({
  egress: await probe(process.env.HECTOR_EGRESS_URL + '/healthz'),
  caldav: await probe('${FAKE_CALDAV_ORIGIN}/healthz'),
  tunnel: await probe('https://example.com/'),
}));
`;

const PROXY_LAUNCHER = `
const config = JSON.parse(await Bun.file('/etc/hector/runner.json').text());
const env = config.mcp.integration.env;
const child = Bun.spawnSync([config.mcp.integration.command, '-e', ${JSON.stringify(PROXY_PROBE)}], {
  env: { PATH: process.env.PATH, HOME: '/tmp', ...env },
});
process.stdout.write(child.stdout);
process.stderr.write(child.stderr);
`;

function proxyProbe(pod: string): Record<string, string> {
  const result = kubectl([
    '-n',
    SANDBOX_NAMESPACE,
    'exec',
    pod,
    '--',
    'env',
    'BUN_BE_BUN=1',
    '/usr/local/bin/hector',
    '-e',
    PROXY_LAUNCHER,
  ]);
  const line = result.stdout.trim().split('\n').at(-1) ?? '';
  try {
    return Object.fromEntries(Object.entries(asRecord(JSON.parse(line))).map(([key, value]) => [key, String(value)]));
  } catch {
    fail(`the proxy probe in ${pod} failed (${result.code}): ${result.stderr.trim()} ${result.stdout.trim()}`);
  }
}

async function openSandboxThread(bearer: string, model: string): Promise<SandboxThread> {
  const modelRef = await ensureMockModel(bearer, model);
  const threadsPath = '/api/v1/threads';
  const created = await api('POST', threadsPath, { bearer, body: {} });
  expectStatus(created, 'POST', threadsPath, 201);
  const threadId = parseBody(`POST ${threadsPath}`, created, ThreadResponse).thread.id;
  const threadPath = `${threadsPath}/${threadId}`;
  const bound = await api('PATCH', threadPath, { bearer, body: { runnerId: 'sandbox', model: modelRef } });
  expectStatus(bound, 'PATCH', threadPath, 200);
  const runnerId = requireString(
    parseBody(`PATCH ${threadPath}`, bound, ThreadResponse).thread.runnerId ?? undefined,
    'sandbox runner id',
  );
  const pod = `sandbox-${runnerId}`;

  const deadline = Date.now() + 180_000;
  for (;;) {
    const reply = await api('GET', '/api/v1/runners', { bearer });
    expectStatus(reply, 'GET', '/api/v1/runners', 200);
    const runner = parseBody('GET /api/v1/runners', reply, RunnerList).items.find((item) => item.id === runnerId);
    if (runner?.kind !== 'sandbox') {
      fail(`runner ${runnerId} is not listed as a sandbox: ${reply.text}`);
    }
    if (runner.online) {
      return { threadId, threadPath, runnerId, pod };
    }
    if (Date.now() > deadline) {
      const described = kubectl(['-n', SANDBOX_NAMESPACE, 'describe', 'pod', pod]);
      fail(`sandbox runner never came online:\n${described.stdout}${described.stderr}`);
    }
    await Bun.sleep(1000);
  }
}

async function deleteSandboxThread(bearer: string, sandbox: SandboxThread): Promise<void> {
  const deleted = await api('DELETE', sandbox.threadPath, { bearer });
  expectStatus(deleted, 'DELETE', sandbox.threadPath, 204);
  const goneBy = Date.now() + 60_000;
  for (;;) {
    const left = kubectl([
      '-n',
      SANDBOX_NAMESPACE,
      'get',
      'pod,pvc,secret',
      '-l',
      `hector.io/runner-id=${sandbox.runnerId}`,
      '-o',
      'name',
    ]);
    if (left.code !== 0) {
      fail(`kubectl get failed: ${left.stderr.trim()}`);
    }
    const remaining = left.stdout.split('\n').filter((line) => line.trim() !== '');
    if (remaining.length === 0) {
      return;
    }
    if (Date.now() > goneBy) {
      fail(`sandbox resources survived the thread deletion: ${remaining.join(', ')}`);
    }
    await Bun.sleep(1000);
  }
}

// served on the pod's loopback, so the sandbox NetworkPolicy stays untouched
function poolReadyCount(): number {
  const result = kubectl([
    '-n',
    SANDBOX_NAMESPACE,
    'get',
    'pods',
    '-l',
    'hector.io/pool=pod',
    '--field-selector',
    'status.phase=Running',
    '-o',
    'jsonpath={.items[*].metadata.name}',
  ]);
  if (result.code !== 0) {
    fail(`kubectl get pool pods failed: ${result.stderr.trim()}`);
  }
  return result.stdout.split(' ').filter((name) => name.trim() !== '').length;
}

async function awaitWarmPool(minimum: number): Promise<void> {
  const deadline = Date.now() + 180_000;
  for (;;) {
    if (poolReadyCount() >= minimum) {
      await Bun.sleep(2000);
      return;
    }
    if (Date.now() > deadline) {
      fail(`the sandbox pool never held ${minimum} running pods`);
    }
    await Bun.sleep(1000);
  }
}

async function bindThreadTimed(bearer: string, modelRef: string): Promise<{ sandbox: SandboxThread; ms: number }> {
  const threadsPath = '/api/v1/threads';
  const created = await api('POST', threadsPath, { bearer, body: {} });
  expectStatus(created, 'POST', threadsPath, 201);
  const threadId = parseBody(`POST ${threadsPath}`, created, ThreadResponse).thread.id;
  const threadPath = `${threadsPath}/${threadId}`;
  const boundAt = Date.now();
  const bound = await api('PATCH', threadPath, { bearer, body: { runnerId: 'sandbox', model: modelRef } });
  expectStatus(bound, 'PATCH', threadPath, 200);
  const runnerId = requireString(
    parseBody(`PATCH ${threadPath}`, bound, ThreadResponse).thread.runnerId ?? undefined,
    'sandbox runner id',
  );
  const deadline = Date.now() + 180_000;
  for (;;) {
    const reply = await api('GET', '/api/v1/runners', { bearer });
    expectStatus(reply, 'GET', '/api/v1/runners', 200);
    const runner = parseBody('GET /api/v1/runners', reply, RunnerList).items.find((item) => item.id === runnerId);
    if (runner?.kind !== 'sandbox') {
      fail(`runner ${runnerId} is not listed as a sandbox: ${reply.text}`);
    }
    if (runner.online) {
      return { sandbox: { threadId, threadPath, runnerId, pod: `sandbox-${runnerId}` }, ms: Date.now() - boundAt };
    }
    if (Date.now() > deadline) {
      fail(`sandbox runner ${runnerId} never came online`);
    }
    await Bun.sleep(25);
  }
}

function serveSandboxPage(pod: string): void {
  const script = [
    'mkdir -p /tmp/smoke-page',
    `printf '<html><body><h1>%s</h1></body></html>' '${SANDBOX_PAGE_TEXT}' > /tmp/smoke-page/index.html`,
    `nohup python3 -m http.server ${SANDBOX_PAGE_PORT} --bind 127.0.0.1 --directory /tmp/smoke-page >/dev/null 2>&1 &`,
    `for _ in $(seq 50); do curl -sf -o /dev/null http://127.0.0.1:${SANDBOX_PAGE_PORT}/ && exit 0; sleep 0.2; done`,
    'exit 1',
  ].join('\n');
  const result = kubectl(['-n', SANDBOX_NAMESPACE, 'exec', pod, '--', 'bash', '-c', script]);
  if (result.code !== 0) {
    fail(`the test page did not start in ${pod} (${result.code}): ${result.stderr.trim()}`);
  }
}

const PURSUIT_WHY = 'the kind smoke wants a Pursuit';
const PURSUIT_DID = 'Wrote notes.md in the sandbox';
const PURSUIT_FILE = 'notes.md';
const PURSUIT_FILE_TEXT = 'smoke pursuit notes\n';
const PURSUIT_TIMEOUT_MS = 120_000;

function sandboxPodExists(runnerId: string): boolean {
  const result = kubectl([
    '-n',
    SANDBOX_NAMESPACE,
    'get',
    'pod',
    '-l',
    `hector.io/runner-id=${runnerId}`,
    '-o',
    'name',
  ]);
  if (result.code !== 0) fail(`kubectl get pod failed: ${result.stderr.trim()}`);
  return result.stdout.trim() !== '';
}

async function triggerHeartbeat(bearer: string): Promise<void> {
  const jobsPath = '/api/v1/jobs';
  const listed = await api('GET', jobsPath, { bearer });
  expectStatus(listed, 'GET', jobsPath, 200);
  const heartbeat = parseBody(`GET ${jobsPath}`, listed, JobList).jobs.find((job) => job.kind === 'heartbeat');
  if (heartbeat === undefined || !heartbeat.enabled) fail(`no enabled heartbeat job: ${listed.text}`);
  const runPath = `${jobsPath}/${heartbeat.id}/run`;
  expectStatus(await api('POST', runPath, { bearer }), 'POST', runPath, 204);
}

async function awaitQueuedPursuit(bearer: string, deadline: number): Promise<string> {
  const path = '/api/v1/pursuits';
  for (;;) {
    const reply = await api('GET', path, { bearer });
    expectStatus(reply, 'GET', path, 200);
    const pursuit = parseBody(`GET ${path}`, reply, PursuitList).pursuits[0];
    if (pursuit !== undefined) return pursuit.id;
    if (Date.now() > deadline) fail('the heartbeat never queued a Pursuit');
    await Bun.sleep(1000);
  }
}

interface FinishedPursuit {
  detail: PursuitDetail;
  podSeen: boolean;
}

async function awaitPursuitDone(bearer: string, pursuitId: string, deadline: number): Promise<FinishedPursuit> {
  const path = `/api/v1/pursuits/${pursuitId}`;
  let podSeen = false;
  for (;;) {
    const reply = await api('GET', path, { bearer });
    expectStatus(reply, 'GET', path, 200);
    const detail = parseBody(`GET ${path}`, reply, PursuitDetail);
    const { status, runnerId } = detail.pursuit;
    if (status === 'done') return { detail, podSeen };
    if (status === 'failed' || status === 'stopped') fail(`the Pursuit ended ${status}: ${reply.text}`);
    if (runnerId !== null && !podSeen) podSeen = sandboxPodExists(runnerId);
    if (Date.now() > deadline) fail(`the Pursuit did not finish in ${PURSUIT_TIMEOUT_MS}ms: ${reply.text}`);
    await Bun.sleep(500);
  }
}

// A warm pool pod can run a mock Pursuit and be stopped between two polls, so a runner hello also proves a pod ran it.
async function runnerHasConnected(bearer: string, runnerId: string): Promise<boolean> {
  const reply = await api('GET', '/api/v1/runners', { bearer });
  expectStatus(reply, 'GET', '/api/v1/runners', 200);
  const runner = parseBody('GET /api/v1/runners', reply, RunnerList).items.find((item) => item.id === runnerId);
  return runner?.lastSeenAt != null;
}

async function awaitPodGone(runnerId: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (sandboxPodExists(runnerId)) {
    if (Date.now() > deadline) fail(`the Pursuit sandbox pod for ${runnerId} survived the run`);
    await Bun.sleep(1000);
  }
}

let currentStep = { n: 0, name: 'setup' };

async function step(n: number, name: string, fn: () => Promise<void>): Promise<void> {
  currentStep = { n, name };
  await fn();
  console.log(`ok ${n} ${name}`);
}

const authenticator = new SoftAuthenticator({ origin: publicOrigin });

let inviteToken = '';
let signupAccess = '';
let signupRefresh = '';
let rotatedAccess = '';
let nativeAccess = '';
let adminAccess = '';
let webCookie = '';
let smokeUser: User | undefined;
let memberUser: User | undefined;
let nativeSession: LoginVerifyResponse | undefined;

async function nativeLogin(): Promise<LoginVerifyResponse> {
  const optionsPath = '/api/v1/auth/login/options';
  const optionsReply = await api('POST', optionsPath, { body: {} });
  expectStatus(optionsReply, 'POST', optionsPath, 200);
  const optionsBody = parseBody(`POST ${optionsPath}`, optionsReply, LoginOptionsResponse);
  const verifyPath = '/api/v1/auth/login/verify';
  const verifyReply = await api('POST', verifyPath, {
    body: {
      challengeId: optionsBody.challengeId,
      response: await authenticator.authenticate(optionsBody.options as unknown as RequestOptions),
      device: { name: 'smoke', client: 'native' },
    },
  });
  expectStatus(verifyReply, 'POST', verifyPath, 200);
  return parseBody(`POST ${verifyPath}`, verifyReply, LoginVerifyResponse);
}

async function redeemInvite(
  token: string,
  deviceName: string,
  verifier: SoftAuthenticator,
): Promise<InviteVerifyResponse> {
  const optionsPath = '/api/v1/auth/invite/options';
  const optionsReply = await api('POST', optionsPath, { body: { token } });
  expectStatus(optionsReply, 'POST', optionsPath, 200);
  const optionsBody = parseBody(`POST ${optionsPath}`, optionsReply, InviteOptionsResponse);
  const verifyPath = '/api/v1/auth/invite/verify';
  const verifyReply = await api('POST', verifyPath, {
    body: {
      challengeId: optionsBody.challengeId,
      token,
      response: await verifier.register(optionsBody.options as unknown as CreationOptions),
      device: { name: deviceName, client: 'native' },
    },
  });
  expectStatus(verifyReply, 'POST', verifyPath, 200);
  return parseBody(`POST ${verifyPath}`, verifyReply, InviteVerifyResponse);
}

async function runAll(): Promise<void> {
  if (publicUrl.protocol !== 'https:') {
    fail(`HECTOR_SMOKE_URL must be https, got ${smokeUrl}`);
  }
  try {
    await lookup(publicUrl.hostname);
    console.log(`target ${publicOrigin} (DNS resolves ${publicUrl.hostname})`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(
      `warning: DNS lookup of ${publicUrl.hostname} failed (${detail}); using https://127.0.0.1:${port} with SNI ${publicUrl.hostname} and Host ${publicUrl.host} instead`,
    );
    transport = {
      origin: `https://127.0.0.1:${port}`,
      wsOrigin: `wss://127.0.0.1:${port}`,
      serverName: publicUrl.hostname,
      hostHeader: publicUrl.host,
      tlsHost: '127.0.0.1',
    };
  }
  console.log(`certificate: ${await withTimeout(peerCertificateInfo(), 20000, 'TLS handshake')}`);
  resetRateBuckets();

  await step(1, 'admin invite via CLI', async () => {
    inviteToken = cliInviteToken();
  });

  await step(2, 'invite redeem signs up a native admin', async () => {
    const signup = await redeemInvite(inviteToken, 'smoke', authenticator);
    if (signup.user.role !== 'admin') {
      fail(`signed-up user role is ${signup.user.role}, expected admin`);
    }
    if (signup.recoveryCodes.length !== 10) {
      fail(`expected 10 recovery codes, got ${signup.recoveryCodes.length}`);
    }
    smokeUser = signup.user;
    signupAccess = requireString(signup.session.accessToken, 'sign-up access token');
    signupRefresh = requireString(signup.session.refreshToken, 'sign-up refresh token');
  });

  await step(3, 'GET /me returns the signed-up user', async () => {
    const path = '/api/v1/me';
    const reply = await api('GET', path, { bearer: signupAccess });
    expectStatus(reply, 'GET', path, 200);
    const me = parseBody(`GET ${path}`, reply, MeResponse);
    if (JSON.stringify(me.user) !== JSON.stringify(smokeUser)) {
      fail(`GET /me returned ${JSON.stringify(me.user)}, expected ${JSON.stringify(smokeUser)}`);
    }
  });

  await step(4, 'refresh rotates the token pair', async () => {
    const path = '/api/v1/auth/refresh';
    const reply = await api('POST', path, { body: { refreshToken: signupRefresh } });
    expectStatus(reply, 'POST', path, 200);
    const refreshed = parseBody(`POST ${path}`, reply, RefreshResponse);
    rotatedAccess = requireString(refreshed.session.accessToken, 'rotated access token');
    const rotatedRefresh = requireString(refreshed.session.refreshToken, 'rotated refresh token');
    if (rotatedAccess === signupAccess || rotatedRefresh === signupRefresh) {
      fail('refresh returned the same tokens instead of rotating them');
    }
  });

  await step(5, 'refresh-token reuse revokes the device', async () => {
    const path = '/api/v1/auth/refresh';
    const reuse = await api('POST', path, { body: { refreshToken: signupRefresh } });
    expectError(reuse, 'POST', path, 401, 'refresh_reused');
    const mePath = '/api/v1/me';
    const me = await api('GET', mePath, { bearer: rotatedAccess });
    expectStatus(me, 'GET', mePath, 401);
  });

  await step(6, 'native login works again', async () => {
    nativeSession = await nativeLogin();
    nativeAccess = requireString(nativeSession.session.accessToken, 'native login access token');
    const path = '/api/v1/me';
    const reply = await api('GET', path, { bearer: nativeAccess });
    expectStatus(reply, 'GET', path, 200);
  });

  await step(7, 'websocket hello, ping/pong, clean close', async () => {
    await websocketRoundtrip(nativeAccess);
  });

  await step(8, 'web login uses cookies, not body tokens', async () => {
    const optionsPath = '/api/v1/auth/login/options';
    const optionsReply = await api('POST', optionsPath, { origin: publicOrigin, body: {} });
    expectStatus(optionsReply, 'POST', optionsPath, 200);
    const optionsBody = parseBody(`POST ${optionsPath}`, optionsReply, LoginOptionsResponse);
    const verifyPath = '/api/v1/auth/login/verify';
    const verifyReply = await api('POST', verifyPath, {
      origin: publicOrigin,
      body: {
        challengeId: optionsBody.challengeId,
        response: await authenticator.authenticate(optionsBody.options as unknown as RequestOptions),
        device: { name: 'smoke-web', client: 'web' },
      },
    });
    expectStatus(verifyReply, 'POST', verifyPath, 200);
    const webLogin = parseBody(`POST ${verifyPath}`, verifyReply, LoginVerifyResponse);
    if (webLogin.session.accessToken !== undefined || webLogin.session.refreshToken !== undefined) {
      fail(`web login leaked tokens in the body: ${verifyReply.text}`);
    }
    const atCookie = cookieEntry(verifyReply.setCookies, '__Host-hector_at');
    const rtCookie = cookieEntry(verifyReply.setCookies, '__Host-hector_rt');
    for (const cookie of [atCookie, rtCookie]) {
      for (const attribute of ['secure', 'httponly', 'samesite=strict']) {
        if (!hasAttribute(cookie, attribute)) {
          fail(`Set-Cookie ${cookie} is missing ${attribute}`);
        }
      }
    }
    webCookie = `${cookiePair(atCookie)}; ${cookiePair(rtCookie)}`;
    const mePath = '/api/v1/me';
    const meReply = await api('GET', mePath, { cookie: webCookie });
    expectStatus(meReply, 'GET', mePath, 200);
  });

  await step(9, 'CSRF is enforced on logout', async () => {
    const path = '/api/v1/auth/logout';
    const noOrigin = await api('POST', path, { cookie: webCookie });
    expectError(noOrigin, 'POST', path, 403, 'csrf_failed');
    const evilOrigin = await api('POST', path, { cookie: webCookie, origin: 'https://evil.example' });
    expectError(evilOrigin, 'POST', path, 403, 'csrf_failed');
    const goodOrigin = await api('POST', path, { cookie: webCookie, origin: publicOrigin });
    expectStatus(goodOrigin, 'POST', path, 204);
    const mePath = '/api/v1/me';
    const me = await api('GET', mePath, { cookie: webCookie });
    expectStatus(me, 'GET', mePath, 401);
  });

  await step(10, 'admin invites a member; members are not admins', async () => {
    const login = await nativeLogin();
    adminAccess = requireString(login.session.accessToken, 'admin session access token');
    const invitesPath = '/api/v1/admin/invites';
    const created = await api('POST', invitesPath, {
      bearer: adminAccess,
      body: { name: 'Member', role: 'member' },
    });
    expectStatus(created, 'POST', invitesPath, 201);
    const invite = parseBody(`POST ${invitesPath}`, created, CreateInviteResponse);
    if (invite.url !== `${publicOrigin}/invite#${invite.token}`) {
      fail(`invite url ${invite.url} does not embed the token as a fragment of the public URL`);
    }
    const memberSignup = await redeemInvite(
      invite.token,
      'smoke-member',
      new SoftAuthenticator({ origin: publicOrigin }),
    );
    if (memberSignup.user.role !== 'member') {
      fail(`redeemed invite produced role ${memberSignup.user.role}, expected member`);
    }
    memberUser = memberSignup.user;
    const memberToken = requireString(memberSignup.session.accessToken, 'member access token');
    const usersPath = '/api/v1/admin/users';
    const forbidden = await api('GET', usersPath, { bearer: memberToken });
    expectError(forbidden, 'GET', usersPath, 403, 'forbidden');
    const listed = await api('GET', usersPath, { bearer: adminAccess });
    expectStatus(listed, 'GET', usersPath, 200);
    const users = parseBody(`GET ${usersPath}`, listed, UserList);
    const ids = new Set(users.items.map((user) => user.id));
    for (const expected of [smokeUser, memberUser]) {
      if (expected === undefined || !ids.has(expected.id)) {
        fail(`admin user list is missing a smoke user: ${JSON.stringify(users.items.map((user) => user.displayName))}`);
      }
    }
  });

  await step(11, 'audit trail records this run', async () => {
    const path = '/api/v1/admin/audit?limit=100';
    const reply = await api('GET', path, { bearer: adminAccess });
    expectStatus(reply, 'GET', path, 200);
    const events = parseBody(`GET ${path}`, reply, AuditPage);
    const actions = new Set(events.items.map((event) => event.action));
    for (const action of ['auth.refresh_reused', 'invite.created', 'invite.redeemed']) {
      if (!actions.has(action)) {
        fail(`audit page (limit=100) is missing ${action}; saw: ${JSON.stringify([...actions])}`);
      }
    }
  });

  await step(12, 'security headers on /me, no CORS header', async () => {
    const path = '/api/v1/me';
    const reply = await api('GET', path, { bearer: adminAccess });
    expectStatus(reply, 'GET', path, 200);
    const hsts = reply.headers.get('strict-transport-security');
    if (hsts === null || hsts === '') {
      fail('missing Strict-Transport-Security');
    }
    const cacheControl = reply.headers.get('cache-control');
    if (cacheControl !== 'no-store') {
      fail(`Cache-Control is ${JSON.stringify(cacheControl)}, expected no-store`);
    }
    const nosniff = reply.headers.get('x-content-type-options');
    if (nosniff !== 'nosniff') {
      fail(`X-Content-Type-Options is ${JSON.stringify(nosniff)}, expected nosniff`);
    }
    const allowOrigin = reply.headers.get('access-control-allow-origin');
    if (allowOrigin !== null) {
      fail(`unexpected Access-Control-Allow-Origin: ${allowOrigin}`);
    }
  });

  let mockModelRef = '';

  await step(13, 'a chat turn against the mock provider streams and persists', async () => {
    const providersPath = '/api/v1/admin/providers';
    const listed = await api('GET', providersPath, { bearer: adminAccess });
    expectStatus(listed, 'GET', providersPath, 200);
    const found = parseBody(`GET ${providersPath}`, listed, ProviderList).items.find(
      (item) => item.name === MOCK_PROVIDER_NAME,
    );
    let provider: Provider;
    if (found === undefined) {
      const created = await api('POST', providersPath, {
        bearer: adminAccess,
        body: {
          name: MOCK_PROVIDER_NAME,
          kind: 'openai_compatible',
          baseUrl: MOCK_BASE_URL,
          models: ['mock-1'],
          enabled: true,
        },
      });
      expectStatus(created, 'POST', providersPath, 201);
      provider = parseBody(`POST ${providersPath}`, created, ProviderResponse).provider;
    } else if (!found.enabled || !found.models.includes('mock-1')) {
      const patched = await api('PATCH', `${providersPath}/${found.id}`, {
        bearer: adminAccess,
        body: { enabled: true, models: Array.from(new Set([...found.models, 'mock-1'])) },
      });
      expectStatus(patched, 'PATCH', `${providersPath}/${found.id}`, 200);
      provider = parseBody(`PATCH ${providersPath}`, patched, ProviderResponse).provider;
    } else {
      provider = found;
    }
    mockModelRef = `${provider.id}/mock-1`;

    const chainPath = '/api/v1/me/model-chain';
    const chainPut = await api('PUT', chainPath, { bearer: adminAccess, body: { chain: [mockModelRef] } });
    expectStatus(chainPut, 'PUT', chainPath, 200);

    const threadsPath = '/api/v1/threads';
    const threadReply = await api('POST', threadsPath, { bearer: adminAccess, body: {} });
    expectStatus(threadReply, 'POST', threadsPath, 201);
    const threadId = parseBody(`POST ${threadsPath}`, threadReply, ThreadResponse).thread.id;

    const events = await streamChatTurn(adminAccess, threadId, 'hello');
    const types = events.map((event) => event.type);
    if (types[0] !== 'start') {
      fail(`chat stream must start with start, got ${JSON.stringify(types)}`);
    }
    const finish = events.at(-1);
    if (finish === undefined || finish.type !== 'finish') {
      fail(`chat stream must end with finish, got ${JSON.stringify(types)}`);
    }
    const streamed = events.flatMap((event) => (event.type === 'delta' ? [event.text] : [])).join('');
    if (streamed !== 'Hello from the mock') {
      fail(`chat deltas concatenated to ${JSON.stringify(streamed)}, expected "Hello from the mock"`);
    }
    if (finish.model !== mockModelRef) {
      fail(`finish model is ${finish.model}, expected ${mockModelRef}`);
    }
    if (finish.usage.inputTokens !== 5 || finish.usage.outputTokens !== 3) {
      fail(`finish usage is ${JSON.stringify(finish.usage)}, expected 5/3`);
    }

    const assistant = await pollAssistant(adminAccess, threadId, 15000);
    if (assistant.status !== 'complete') {
      fail(`assistant status is ${assistant.status}, expected complete`);
    }
    if (assistant.content !== 'Hello from the mock') {
      fail(`assistant content is ${JSON.stringify(assistant.content)}, expected "Hello from the mock"`);
    }
    if (assistant.model !== mockModelRef) {
      fail(`assistant model is ${assistant.model}, expected ${mockModelRef}`);
    }
  });

  await step(14, 'GET / serves the web app over TLS with the html CSP', async () => {
    const path = '/';
    const reply = await api('GET', path);
    expectStatus(reply, 'GET', path, 200);
    const contentType = reply.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html')) {
      fail(`GET / content-type is ${JSON.stringify(contentType)}, expected text/html`);
    }
    const csp = reply.headers.get('content-security-policy');
    if (csp !== HTML_CSP) {
      fail(`GET / CSP is ${JSON.stringify(csp)}, expected ${HTML_CSP}`);
    }
    if (!/<html/i.test(reply.text)) {
      fail('GET / body does not contain an <html> element');
    }
  });

  await step(15, 'a sandbox thread runs shell_run in an isolated pod', async () => {
    const sandbox = await openSandboxThread(adminAccess, 'mock-shell');
    const { pod } = sandbox;

    const events = await streamChatTurn(adminAccess, sandbox.threadId, 'run the shell');
    const types = events.map((event) => event.type);
    if (types.includes('approval-request')) {
      fail(`a sandbox shell_run asked for approval: ${JSON.stringify(types)}`);
    }
    const result = events.find((event) => event.type === 'tool-result');
    if (result === undefined || result.type !== 'tool-result') {
      fail(`the sandbox turn produced no tool-result: ${JSON.stringify(events)}`);
    }
    const stdout = String(asRecord(result.output).stdout ?? '');
    if (!/^hi$/m.test(stdout) || !/^10001$/m.test(stdout)) {
      fail(`shell_run stdout is ${JSON.stringify(stdout)}, expected hi and 10001`);
    }
    console.log(`  sandbox shell_run stdout: ${JSON.stringify(stdout)}`);

    const apiServer = sandboxCurl(pod, '-k https://kubernetes.default.svc/version');
    if (!CURL_CONNECT_FAILURES.has(apiServer)) {
      fail(`the Kubernetes API is reachable from the sandbox (curl exit ${apiServer})`);
    }
    const postgres = sandboxCurl(pod, 'http://hector-db-rw.hector.svc:5432/');
    if (!CURL_CONNECT_FAILURES.has(postgres)) {
      fail(`Postgres is reachable from the sandbox (curl exit ${postgres})`);
    }
    const broker = sandboxCurl(pod, '-f http://hector-broker.hector.svc:8081/healthz');
    if (broker !== 0) {
      fail(`the broker is not reachable from the sandbox (curl exit ${broker})`);
    }
    const egress = sandboxCurl(pod, 'http://hector-egress.hector.svc:8090/healthz');
    if (!CURL_CONNECT_FAILURES.has(egress)) {
      fail(`the egress proxy is reachable from an ordinary sandbox (curl exit ${egress})`);
    }
    console.log(
      `  sandbox network: kubernetes api curl-exit=${apiServer}, postgres curl-exit=${postgres}, broker curl-exit=${broker}, egress curl-exit=${egress}`,
    );

    const nixVersion = kubectl(['-n', SANDBOX_NAMESPACE, 'exec', pod, '--', 'nix', '--version']);
    if (nixVersion.code !== 0 || !nixVersion.stdout.includes('2.31.5')) {
      fail(
        `nix --version in ${pod} exited ${nixVersion.code}: ${nixVersion.stdout.trim()} ${nixVersion.stderr.trim()}`,
      );
    }
    const nixWritable = kubectl([
      '-n',
      SANDBOX_NAMESPACE,
      'exec',
      pod,
      '--',
      'bash',
      '-c',
      'test -w /nix/store || test -w /nix',
    ]);
    if (nixWritable.code !== 0) {
      fail(`/nix is not writable in ${pod} (exit ${nixWritable.code}): ${nixWritable.stderr.trim()}`);
    }
    console.log(`  sandbox nix: ${nixVersion.stdout.trim()}, /nix writable`);

    await deleteSandboxThread(adminAccess, sandbox);
  });

  await step(16, 'a sandbox runner snapshots a local page with headless Chromium', async () => {
    const sandbox = await openSandboxThread(adminAccess, 'mock-browser');
    serveSandboxPage(sandbox.pod);

    const events = await streamChatTurn(adminAccess, sandbox.threadId, 'open the test page');
    const types = events.map((event) => event.type);
    if (types.includes('approval-request')) {
      fail(`a sandbox browser read asked for approval: ${JSON.stringify(types)}`);
    }
    const results = events.flatMap((event) => (event.type === 'tool-result' ? [event] : []));
    const snapshot = results.find((event) => event.name === 'browser_snapshot');
    if (snapshot === undefined || results.some((event) => event.isError)) {
      const logs = kubectl(['-n', SANDBOX_NAMESPACE, 'logs', sandbox.pod, '--tail=40']);
      fail(`the browser turn did not snapshot cleanly: ${JSON.stringify(results)}\n${logs.stdout}${logs.stderr}`);
    }
    const text = String(asRecord(snapshot.output).text ?? '');
    if (!text.includes(SANDBOX_PAGE_TEXT)) {
      fail(`browser_snapshot does not contain ${JSON.stringify(SANDBOX_PAGE_TEXT)}: ${text}`);
    }
    console.log(`  sandbox browser tools: ${results.map((event) => event.name).join(', ')}`);

    await deleteSandboxThread(adminAccess, sandbox);
  });

  await step(20, 'a warm pool bind shows an online runner within 500 ms', async () => {
    await awaitWarmPool(1);
    const modelRef = await ensureMockModel(adminAccess, 'mock-shell');
    const warm = await bindThreadTimed(adminAccess, modelRef);
    console.log(`  warm bind took ${warm.ms} ms to an online runner`);
    if (warm.ms >= 500) {
      fail(`the warm bind took ${warm.ms} ms, expected under 500 ms`);
    }
    await deleteSandboxThread(adminAccess, warm.sandbox);
  });

  await step(21, 'binds beyond the warm pool fall back to cold sandboxes within 10 s', async () => {
    await awaitWarmPool(1);
    const modelRef = await ensureMockModel(adminAccess, 'mock-shell');
    const binds = await Promise.all([
      bindThreadTimed(adminAccess, modelRef),
      bindThreadTimed(adminAccess, modelRef),
      bindThreadTimed(adminAccess, modelRef),
      bindThreadTimed(adminAccess, modelRef),
    ]);
    console.log(`  drained-pool bind times: ${binds.map((bind) => `${bind.ms}ms`).join(', ')}`);
    for (const bind of binds) {
      if (bind.ms >= 10_000) {
        fail(`a cold bind took ${bind.ms} ms to an online runner, expected under 10 s`);
      }
    }
    for (const bind of binds) await deleteSandboxThread(adminAccess, bind.sandbox);
    await awaitWarmPool(2);
  });

  await step(
    17,
    'fastmail-calendar lists events from the in-cluster fake CalDAV through the egress proxy',
    async () => {
      const userId = requireString(smokeUser?.id, 'smoke user id');
      const setupThread = await openModelThread(adminAccess, 'mock-fastmail-setup');
      const answered: string[] = [];
      const setup = await streamChatTurn(adminAccess, setupThread, 'connect my fastmail calendar', {
        timeoutMs: INTEGRATION_TURN_MS,
        onApproval: async (event) => {
          answered.push(event.kind);
          if (event.kind === 'secret') {
            const path = `/api/v1/secrets/requests/${event.approvalId}`;
            const reply = await api('POST', path, {
              bearer: adminAccess,
              body: { fields: { username: FASTMAIL_USERNAME, password: FASTMAIL_PASSWORD } },
            });
            expectStatus(reply, 'POST', path, 200);
            return;
          }
          if (event.kind === 'install') {
            const versionId = requireString(
              typeof event.payload === 'object' && event.payload !== null && 'versionId' in event.payload
                ? event.payload.versionId
                : undefined,
              'install versionId',
            );
            const path = '/api/v1/integrations/fastmail-calendar/install';
            const reply = await api('POST', path, { bearer: adminAccess, body: { versionId } });
            expectStatus(reply, 'POST', path, 200);
            return;
          }
          fail(`unexpected ${event.kind} approval for ${event.tool}`);
        },
      });
      if (JSON.stringify(answered) !== JSON.stringify(['secret', 'install'])) {
        fail(`expected a secret card then an install card, got ${JSON.stringify(answered)}`);
      }
      const setupResults = toolResults(setup);
      if (setupResults.length !== 2 || setupResults.some((event) => event.isError)) {
        fail(`the setup turn did not store the secret and install: ${JSON.stringify(setupResults)}`);
      }

      const eventsThread = await openModelThread(adminAccess, 'mock-fastmail-events');
      const listed = toolResults(
        await streamChatTurn(adminAccess, eventsThread, 'what is on my calendar', { timeoutMs: INTEGRATION_TURN_MS }),
      );
      const events = listed.find((event) => event.name === 'fastmail-calendar__events_list');
      const text = String(asRecord(events?.output ?? {}).text ?? '');
      if (events === undefined || events.isError || !text.includes(FASTMAIL_EVENT_TITLE)) {
        fail(`events_list did not return ${JSON.stringify(FASTMAIL_EVENT_TITLE)}: ${JSON.stringify(listed)}`);
      }
      if (text.includes(FASTMAIL_PASSWORD)) {
        fail('events_list output contains the app password');
      }
      console.log(`  events_list returned ${JSON.stringify(FASTMAIL_EVENT_TITLE)} through the egress proxy`);

      const pod = integrationPod(userId);
      const direct = sandboxCurl(pod, `--noproxy '*' ${FAKE_CALDAV_ORIGIN}/healthz`);
      if (!CURL_CONNECT_FAILURES.has(direct)) {
        fail(`the integration pod reached the fake CalDAV server directly (curl exit ${direct})`);
      }
      const apiServer = sandboxCurl(pod, "--noproxy '*' -k https://kubernetes.default.svc/version");
      if (!CURL_CONNECT_FAILURES.has(apiServer)) {
        fail(`the Kubernetes API is reachable from the integration pod (curl exit ${apiServer})`);
      }
      const broker = sandboxCurl(pod, "--noproxy '*' -f http://hector-broker.hector.svc:8081/healthz");
      if (broker !== 0) {
        fail(`the broker is not reachable from the integration pod (curl exit ${broker})`);
      }
      const proxied = proxyProbe(pod);
      if (proxied.egress !== '200:') {
        fail(`a request to the egress URL did not go direct under NO_PROXY: ${JSON.stringify(proxied)}`);
      }
      if (proxied.caldav !== '404:not_found') {
        fail(`a plain-http request did not go through HTTP_PROXY: ${JSON.stringify(proxied)}`);
      }
      if (!proxied.tunnel?.startsWith('error:')) {
        fail(`an https request to a host outside the manifest got through the proxy: ${JSON.stringify(proxied)}`);
      }
      console.log(
        `  integration pod network: fake caldav curl-exit=${direct}, kubernetes api curl-exit=${apiServer}, broker curl-exit=${broker}; under BUN_BE_BUN=1 ${JSON.stringify(proxied)}`,
      );
    },
  );

  await step(18, 'a heartbeat queues a Pursuit that runs in a sandbox pod and posts its deliverable', async () => {
    const heartbeatRef = await ensureMockModel(adminAccess, 'mock-heartbeat');
    const pursuitRef = await ensureMockModel(adminAccess, 'mock-pursuit');
    const chainPath = '/api/v1/me/model-chain';
    const settingsPath = '/api/v1/me/settings';
    expectStatus(
      await api('PUT', chainPath, { bearer: adminAccess, body: { chain: [heartbeatRef] } }),
      'PUT',
      chainPath,
      200,
    );
    const configured = await api('PUT', settingsPath, {
      bearer: adminAccess,
      body: {
        notifications: { heartbeatHours: 24 },
        pursuits: { enabled: true, pursuitRunner: 'sandbox', pursuitModel: [pursuitRef] },
      },
    });
    expectStatus(configured, 'PUT', settingsPath, 200);
    if (parseBody(`PUT ${settingsPath}`, configured, UserSettings).pursuits.pursuitModel?.[0] !== pursuitRef) {
      fail(`pursuitModel was not saved: ${configured.text}`);
    }

    const deadline = Date.now() + PURSUIT_TIMEOUT_MS;
    await triggerHeartbeat(adminAccess);
    const pursuitId = await awaitQueuedPursuit(adminAccess, deadline);
    const { detail, podSeen } = await awaitPursuitDone(adminAccess, pursuitId, deadline);
    const { pursuit, deliverable } = detail;
    const runnerId = requireString(pursuit.runnerId ?? undefined, 'Pursuit runner id');
    const threadId = requireString(pursuit.threadId ?? undefined, 'Pursuit thread id');
    if (!podSeen && !(await runnerHasConnected(adminAccess, runnerId))) {
      fail(`no sandbox pod was seen for the Pursuit runner ${runnerId}`);
    }
    await awaitPodGone(runnerId);

    const threadPath = `/api/v1/threads/${threadId}`;
    const threadReply = await api('GET', threadPath, { bearer: adminAccess });
    expectStatus(threadReply, 'GET', threadPath, 200);
    const thread = parseBody(`GET ${threadPath}`, threadReply, ThreadDetail);
    if (thread.thread.runnerId !== runnerId) {
      fail(`the Pursuit thread is bound to ${thread.thread.runnerId}, expected ${runnerId}`);
    }
    const attachment = lastAssistant(thread.messages).attachments.find((item) => item.name === PURSUIT_FILE);
    if (attachment === undefined) fail(`the Pursuit reply has no ${PURSUIT_FILE} attachment: ${threadReply.text}`);
    const filePath = `/api/v1/attachments/${attachment.id}`;
    const file = await api('GET', filePath, { bearer: adminAccess });
    expectStatus(file, 'GET', filePath, 200);
    if (file.text !== PURSUIT_FILE_TEXT) {
      fail(`${PURSUIT_FILE} holds ${JSON.stringify(file.text)}, expected ${JSON.stringify(PURSUIT_FILE_TEXT)}`);
    }

    const itemId = requireString(deliverable?.id, 'Pursuit deliverable id');
    const inboxPath = '/api/v1/inbox?limit=100';
    const inboxReply = await api('GET', inboxPath, { bearer: adminAccess });
    expectStatus(inboxReply, 'GET', inboxPath, 200);
    const item = parseBody(`GET ${inboxPath}`, inboxReply, InboxPage).items.find((entry) => entry.id === itemId);
    if (item?.kind !== 'pursuit' || item.threadId !== threadId) {
      fail(`the deliverable ${itemId} is not a pursuit item for ${threadId}: ${JSON.stringify(item)}`);
    }
    const headline = `**Noticed** ${PURSUIT_WHY} → **did** ${PURSUIT_DID} → **here it is**`;
    if (!item.body.startsWith(headline) || !item.body.includes(`**Attachments**\n- ${PURSUIT_FILE}`)) {
      fail(`the deliverable body is ${JSON.stringify(item.body)}`);
    }
    console.log(`  Pursuit ${pursuitId} ran on sandbox ${runnerId} and delivered ${PURSUIT_FILE}`);

    await deleteSandboxThread(adminAccess, { threadId, threadPath, runnerId, pod: `sandbox-${runnerId}` });

    expectStatus(
      await api('PUT', chainPath, { bearer: adminAccess, body: { chain: [mockModelRef] } }),
      'PUT',
      chainPath,
      200,
    );
    const disabled = await api('PUT', settingsPath, {
      bearer: adminAccess,
      body: { notifications: { heartbeatHours: 0 } },
    });
    expectStatus(disabled, 'PUT', settingsPath, 200);
  });

  await step(19, 'a config-declared provider syncs, guards writes and serves a user without a chain', async () => {
    const providersPath = '/api/v1/admin/providers';
    const listed = await api('GET', providersPath, { bearer: adminAccess });
    expectStatus(listed, 'GET', providersPath, 200);
    const configProvider = parseBody(`GET ${providersPath}`, listed, ProviderList).items.find(
      (item) => item.name === CONFIG_PROVIDER_NAME,
    );
    if (configProvider === undefined) {
      fail(`the config-declared provider ${CONFIG_PROVIDER_NAME} is missing: ${listed.text}`);
    }
    if (configProvider.source !== 'config') {
      fail(`the config provider source is ${configProvider.source}, expected config`);
    }
    if (!configProvider.modelsAuto) {
      fail('the config provider does not keep models in sync');
    }
    if (!configProvider.models.includes('mock-1')) {
      fail(`the config provider models are ${JSON.stringify(configProvider.models)}, expected mock-1`);
    }

    const settingsPath = '/api/v1/admin/settings';
    const settings = await api('GET', settingsPath, { bearer: adminAccess });
    expectStatus(settings, 'GET', settingsPath, 200);
    const expectedRef = `${configProvider.id}/mock-1`;
    const chain = parseBody(`GET ${settingsPath}`, settings, AdminSettings).defaultModelChain;
    if (JSON.stringify(chain) !== JSON.stringify([expectedRef])) {
      fail(`the default model chain is ${JSON.stringify(chain)}, expected ${JSON.stringify([expectedRef])}`);
    }

    const managedPatchPath = `${providersPath}/${configProvider.id}`;
    expectError(
      await api('PATCH', managedPatchPath, { bearer: adminAccess, body: { enabled: false } }),
      'PATCH',
      managedPatchPath,
      409,
      'provider_managed',
    );
    expectError(
      await api('DELETE', managedPatchPath, { bearer: adminAccess }),
      'DELETE',
      managedPatchPath,
      409,
      'provider_managed',
    );

    const invitesPath = '/api/v1/admin/invites';
    const inviteReply = await api('POST', invitesPath, {
      bearer: adminAccess,
      body: { name: 'Fresh', role: 'member' },
    });
    expectStatus(inviteReply, 'POST', invitesPath, 201);
    const invite = parseBody(`POST ${invitesPath}`, inviteReply, CreateInviteResponse);
    const fresh = await redeemInvite(invite.token, 'smoke-fresh', new SoftAuthenticator({ origin: publicOrigin }));
    const freshAccess = requireString(fresh.session.accessToken, 'fresh member access token');

    const threadsPath = '/api/v1/threads';
    const threadReply = await api('POST', threadsPath, { bearer: freshAccess, body: {} });
    expectStatus(threadReply, 'POST', threadsPath, 201);
    const threadId = parseBody(`POST ${threadsPath}`, threadReply, ThreadResponse).thread.id;

    const events = await streamChatTurn(freshAccess, threadId, 'hello');
    const types = events.map((event) => event.type);
    const finish = events.at(-1);
    if (finish === undefined || finish.type !== 'finish') {
      fail(`the fresh user's stream did not finish: ${JSON.stringify(types)}`);
    }
    if (finish.model !== expectedRef) {
      fail(`the fresh user was served by ${finish.model}, expected the default chain ${expectedRef}`);
    }
    const streamed = events.flatMap((event) => (event.type === 'delta' ? [event.text] : [])).join('');
    if (streamed !== 'Hello from the mock') {
      fail(`the fresh user got ${JSON.stringify(streamed)}, expected "Hello from the mock"`);
    }
    console.log(`  config provider ${configProvider.id} served ${expectedRef} to a user with no chain`);
  });
}

try {
  await runAll();
} catch (err) {
  const detail = err instanceof Error ? err.message : String(err);
  console.error(`FAIL ${currentStep.n} ${currentStep.name}: ${detail}`);
  process.exit(1);
}
