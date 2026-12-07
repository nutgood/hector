import { lookup } from 'node:dns/promises';
import { connect } from 'node:tls';
import {
  AuditEvent,
  CreateInviteResponse,
  ErrorBody,
  InviteOptionsResponse,
  InviteToken,
  InviteVerifyResponse,
  LoginOptionsResponse,
  LoginVerifyResponse,
  MeResponse,
  page,
  RefreshResponse,
  type User,
  UserList,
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
}

try {
  await runAll();
} catch (err) {
  const detail = err instanceof Error ? err.message : String(err);
  console.error(`FAIL ${currentStep.n} ${currentStep.name}: ${detail}`);
  process.exit(1);
}
