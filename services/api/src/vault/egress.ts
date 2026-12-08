import type { LookupAddress, LookupOptions } from 'node:dns';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import net, { type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import type { Clock, Logger } from '@hector/core';
import { type Db, ping } from '@hector/db';
import { z } from 'zod';
import type { AuditWriter } from '../audit';
import type { WebOverrides } from '../deps';
import { type HostResolver, type PublicAddress, resolvePublicAddress, SsrfError } from '../web';
import {
  checkFetchTarget,
  hostAllowed,
  hostMatches,
  inboundHeaders,
  isSafeHeaderValue,
  isTrustedAuthority,
  normalizeHost,
  outboundHeaders,
  parseAuthority,
  TUNNEL_PORT,
} from './egress-policy';
import { markSecretsUsed, type ResolvedPlaceholders, resolvePlaceholders } from './egress-secrets';
import { type EgressGrant, findEgressGrant } from './egress-tokens';
import { OAuthReconnectRequiredError, OAuthTokenError, type TokenDeps } from './oauth';
import { placeholderRefs, substitutePlaceholders } from './placeholders';
import { createRedactor, createStreamRedactor, type RedactionEntry } from './redact';
import { readClientHello } from './tls-sni';

export const MAX_FETCH_BODY_BYTES = 1024 * 1024;
export const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_ENVELOPE_BYTES = 8 * MAX_FETCH_BODY_BYTES;
const UPSTREAM_IDLE_MS = 60_000;
const TUNNEL_IDLE_MS = 10 * 60_000;
const CLIENT_HELLO_TIMEOUT_MS = 10_000;
export const EGRESS_ERROR_HEADER = 'x-hector-egress-error';

export interface EgressOptions {
  db: Db;
  clock: Clock;
  logger: Logger;
  secretKey: CryptoKey;
  audit: AuditWriter;
  port: number;
  hostname?: string;
  resolver?: HostResolver;
  trustedOrigins?: readonly string[];
  testOriginMap?: Readonly<Record<string, string>>;
  tokenFetch?: typeof fetch;
}

export interface RunningEgress {
  port: number;
  stop(): Promise<void>;
}

const FetchEnvelope = z.strictObject({
  url: z.string().min(1).max(8192),
  method: z
    .string()
    .regex(/^[A-Z]{1,16}$/)
    .refine((method) => method !== 'CONNECT' && method !== 'TRACE')
    .default('GET'),
  headers: z.record(z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,256}$/), z.string().max(16_384)).default({}),
  body: z.string().optional(),
});
type FetchEnvelope = z.infer<typeof FetchEnvelope>;

const failures = {
  invalid_token: [401, 'Egress token is invalid'],
  invalid_request: [400, 'Request is invalid'],
  body_too_large: [413, 'Request body is too large'],
  url_not_allowed: [403, 'URL is not allowed'],
  host_not_allowed: [403, 'Host is not allowed'],
  secret_not_allowed: [403, 'Secret is not available for this request'],
  secret_needs_reconnect: [403, 'Secret needs to be reconnected'],
  secret_refresh_failed: [502, 'Secret could not be refreshed'],
  address_not_allowed: [403, 'Address is not allowed'],
  upstream_unreachable: [502, 'Upstream is unreachable'],
  upstream_timeout: [504, 'Upstream timed out'],
  response_too_large: [502, 'Upstream response is too large'],
  not_found: [404, 'Not found'],
  internal: [500, 'Internal server error'],
} as const;
type FailureCode = keyof typeof failures;

class EgressFailure extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...extra });
  res.end(payload);
}

function sendFailure(res: ServerResponse, code: FailureCode): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const [status, message] = failures[code];
  sendJson(res, status, { error: { code, message } }, { [EGRESS_ERROR_HEADER]: code });
}

function bearerToken(header: string | undefined): string {
  const value = header ?? '';
  if (value.startsWith('Bearer ')) return value.slice('Bearer '.length).trim();
  if (value.startsWith('Basic ')) {
    const decoded = Buffer.from(value.slice('Basic '.length).trim(), 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    return separator === -1 ? decoded : decoded.slice(separator + 1);
  }
  return '';
}

async function readEnvelope(req: IncomingMessage): Promise<FetchEnvelope> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_ENVELOPE_BYTES) throw new EgressFailure('body_too_large');
    chunks.push(buffer);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new EgressFailure('invalid_request');
  }
  const envelope = FetchEnvelope.safeParse(parsed);
  if (!envelope.success) throw new EgressFailure('invalid_request');
  if (envelope.data.body !== undefined && Buffer.byteLength(envelope.data.body) > MAX_FETCH_BODY_BYTES) {
    throw new EgressFailure('body_too_large');
  }
  return envelope.data;
}

function pinnedLookup(pinned: PublicAddress) {
  return (
    _hostname: string,
    options: LookupOptions,
    callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  ): void => {
    if (options.all === true) callback(null, [pinned]);
    else callback(null, pinned.address, pinned.family);
  };
}

export async function startEgress(opts: EgressOptions): Promise<RunningEgress> {
  const { db, clock, logger, secretKey, audit } = opts;
  const trustedOrigins = opts.trustedOrigins ?? [];
  const testOriginMap = new Map(Object.entries(opts.testOriginMap ?? {}));
  if (testOriginMap.size > 0) logger.warn({ origins: [...testOriginMap.keys()] }, 'egress test origin map is set');
  const web: WebOverrides = {};
  if (opts.resolver !== undefined) web.resolver = opts.resolver;
  if (opts.tokenFetch !== undefined) web.fetch = opts.tokenFetch;
  const tokenDeps: TokenDeps = { db: { auth: db }, clock, secretKey, web };
  let stopping = false;
  const tunnels = new Set<Duplex>();

  async function grantFor(header: string | undefined): Promise<EgressGrant | null> {
    const token = bearerToken(header);
    return token === '' ? null : findEgressGrant(db, clock, token);
  }

  async function pin(host: string): Promise<PublicAddress> {
    try {
      return await resolvePublicAddress(host, opts.resolver);
    } catch (err) {
      throw new EgressFailure(err instanceof SsrfError ? 'address_not_allowed' : 'upstream_unreachable');
    }
  }

  // test-only trusted origins may name a hostname that the test resolver maps to a loopback target
  async function trustedAddress(host: string): Promise<PublicAddress | undefined> {
    if (net.isIP(host) !== 0 || opts.resolver === undefined) return undefined;
    const first = (await opts.resolver(host))[0];
    return first === undefined ? undefined : { address: first.address, family: first.family === 6 ? 6 : 4 };
  }

  async function recordUse(grant: EgressGrant, host: string, resolved: ResolvedPlaceholders): Promise<void> {
    await markSecretsUsed(
      db,
      resolved.used.map((secret) => secret.id),
      clock.now(),
    );
    await audit.write({
      action: 'secret.use',
      subjectUserId: grant.userId,
      data: { integration: grant.integration, host, names: resolved.used.map((secret) => secret.name) },
    });
  }

  async function substitute(
    grant: EgressGrant,
    host: string,
    envelope: FetchEnvelope,
  ): Promise<{ headers: Record<string, string>; body: string | undefined; resolved: ResolvedPlaceholders | null }> {
    const headerValues = Object.values(envelope.headers);
    const refs = placeholderRefs(envelope.body === undefined ? headerValues : [...headerValues, envelope.body]);
    if (refs.length === 0) return { headers: envelope.headers, body: envelope.body, resolved: null };
    const resolved = await resolvePlaceholders(
      tokenDeps,
      { userId: grant.userId, integration: grant.integration, host },
      refs,
    ).catch((err: unknown) => {
      if (err instanceof OAuthReconnectRequiredError) throw new EgressFailure('secret_needs_reconnect');
      if (err instanceof OAuthTokenError) throw new EgressFailure('secret_refresh_failed');
      throw err;
    });
    if (resolved === null) throw new EgressFailure('secret_not_allowed');
    const headers = Object.fromEntries(
      Object.entries(envelope.headers).map(([name, value]) => [name, substitutePlaceholders(value, resolved.values)]),
    );
    const body = envelope.body === undefined ? undefined : substitutePlaceholders(envelope.body, resolved.values);
    return { headers, body, resolved };
  }

  function relay(
    upstream: IncomingMessage,
    res: ServerResponse,
    entries: RedactionEntry[],
    onDone: (status: number) => void,
  ): void {
    const declared = Number(upstream.headers['content-length'] ?? '0');
    if (declared > MAX_RESPONSE_BYTES) {
      upstream.destroy();
      sendFailure(res, 'response_too_large');
      return;
    }
    const redactText = createRedactor(entries).text;
    const body = createStreamRedactor(entries);
    for (const [name, value] of inboundHeaders(upstream.rawHeaders)) res.appendHeader(name, redactText(value));
    res.writeHead(upstream.statusCode ?? 502);
    let received = 0;
    upstream.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > MAX_RESPONSE_BYTES) {
        upstream.destroy();
        res.destroy();
        return;
      }
      const out = body.push(chunk);
      if (out.length > 0 && !res.write(out)) {
        upstream.pause();
        res.once('drain', () => upstream.resume());
      }
    });
    upstream.on('end', () => {
      res.end(body.flush());
      onDone(upstream.statusCode ?? 502);
    });
    upstream.on('error', () => res.destroy());
  }

  async function handleFetch(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const grant = await grantFor(req.headers.authorization);
    if (grant === null) throw new EgressFailure('invalid_token');
    const envelope = await readEnvelope(req);
    const target = checkFetchTarget(envelope.url, trustedOrigins);
    if (!target.ok) throw new EgressFailure('url_not_allowed');
    const host = normalizeHost(target.url.hostname);
    if (!hostAllowed(host, grant.allowedHosts)) throw new EgressFailure('host_not_allowed');
    const { headers, body, resolved } = await substitute(grant, host, envelope);
    if (!Object.values(headers).every(isSafeHeaderValue)) throw new EgressFailure('invalid_request');
    const mapped = testOriginMap.get(target.url.origin);
    const destination =
      mapped === undefined ? target.url : new URL(`${target.url.pathname}${target.url.search}`, mapped);
    let pinned: PublicAddress | undefined;
    if (mapped === undefined) pinned = target.trusted ? await trustedAddress(host) : await pin(host);
    const outbound = outboundHeaders(headers);
    if (body !== undefined) outbound.push(['content-length', String(Buffer.byteLength(body))]);
    if (resolved !== null) await recordUse(grant, host, resolved);
    const entries = resolved?.redactions ?? [];
    const requestOptions: https.RequestOptions = {
      method: envelope.method,
      hostname: destination.hostname,
      port: destination.port === '' ? undefined : Number(destination.port),
      path: `${destination.pathname}${destination.search}`,
      headers: Object.fromEntries(outbound),
      servername: pinned === undefined || net.isIP(host) !== 0 ? undefined : host,
      lookup: pinned === undefined ? undefined : pinnedLookup(pinned),
      agent: false,
    };
    const client = destination.protocol === 'https:' ? https : http;
    await new Promise<void>((resolve) => {
      const upstream = client.request(requestOptions, (response) => {
        relay(response, res, entries, (status) => {
          logger.info(
            { integration: grant.integration, userId: grant.userId, host, method: envelope.method, status },
            'egress fetch',
          );
          resolve();
        });
        response.on('error', () => resolve());
      });
      upstream.setTimeout(UPSTREAM_IDLE_MS, () => upstream.destroy(new EgressFailure('upstream_timeout')));
      upstream.on('error', (err) => {
        const code = err instanceof EgressFailure ? err.code : 'upstream_unreachable';
        logger.warn({ integration: grant.integration, host, code }, 'egress upstream failed');
        sendFailure(res, code);
        resolve();
      });
      res.on('close', () => {
        if (!res.writableFinished) upstream.destroy();
        resolve();
      });
      upstream.end(body);
    });
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0];
    const key = `${req.method} ${path}`;
    if (key === 'GET /healthz') return sendJson(res, 200, { ok: true });
    if (key === 'GET /readyz') {
      const ready = !stopping && (await ping(db, 1000));
      return sendJson(res, ready ? 200 : 503, { ok: ready });
    }
    if (key === 'POST /fetch') return handleFetch(req, res);
    throw new EgressFailure('not_found');
  }

  function refuseTunnel(socket: Duplex, status: 403 | 407 | 400 | 502): void {
    const reasons = { 400: 'Bad Request', 403: 'Forbidden', 407: 'Proxy Authentication Required', 502: 'Bad Gateway' };
    const challenge = status === 407 ? 'Proxy-Authenticate: Bearer\r\n' : '';
    socket.end(`HTTP/1.1 ${status} ${reasons[status]}\r\n${challenge}Content-Length: 0\r\nConnection: close\r\n\r\n`);
  }

  async function handleConnect(req: IncomingMessage, client: Duplex, head: Buffer): Promise<void> {
    const grant = await grantFor(req.headers['proxy-authorization']);
    if (grant === null) return refuseTunnel(client, 407);
    const raw = req.url ?? '';
    const authority = parseAuthority(raw);
    if (authority === null) return refuseTunnel(client, 400);
    const trusted = isTrustedAuthority(raw, trustedOrigins);
    if ((!trusted && authority.port !== TUNNEL_PORT) || !hostAllowed(authority.host, grant.allowedHosts)) {
      logger.info({ integration: grant.integration, host: authority.host }, 'egress tunnel refused');
      return refuseTunnel(client, 403);
    }
    let address = authority.host;
    if (!trusted) {
      try {
        address = (await pin(authority.host)).address;
      } catch (err) {
        return refuseTunnel(client, err instanceof EgressFailure && err.code === 'address_not_allowed' ? 403 : 502);
      }
    }
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    // trusted origins are test-only plain-http fakes, so there is no ClientHello to check
    const hello = trusted
      ? { bytes: head, serverName: authority.host }
      : await readClientHello(client, head, CLIENT_HELLO_TIMEOUT_MS);
    if (hello === null || hello.serverName === null || !hostMatches(hello.serverName, authority.host)) {
      logger.info({ integration: grant.integration, host: authority.host }, 'egress tunnel refused: tls server name');
      client.destroy();
      return;
    }
    const upstream: Socket = net.connect({ host: address, port: authority.port });
    upstream.setTimeout(TUNNEL_IDLE_MS, () => upstream.destroy());
    upstream.on('connect', () => {
      logger.info({ integration: grant.integration, userId: grant.userId, host: authority.host }, 'egress tunnel');
      if (hello.bytes.length > 0) upstream.write(hello.bytes);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
    client.on('close', () => upstream.destroy());
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      if (err instanceof EgressFailure) return sendFailure(res, err.code);
      logger.error({ errName: err instanceof Error ? err.name : 'unknown' }, 'egress request failed');
      sendFailure(res, 'internal');
    });
  });
  server.on('connect', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    tunnels.add(socket);
    socket.on('close', () => tunnels.delete(socket));
    socket.on('error', () => socket.destroy());
    handleConnect(req, socket, head).catch((err: unknown) => {
      logger.error({ errName: err instanceof Error ? err.name : 'unknown' }, 'egress tunnel failed');
      socket.destroy();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.hostname, () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('egress server has no port');
  return {
    port: address.port,
    stop: async () => {
      stopping = true;
      for (const socket of tunnels) socket.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
