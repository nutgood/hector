# 01 · Architecture and conventions (M0)

## Repository layout

```
apps/                      (M1+) mobile, desktop, cli
services/api/              @hector/api — HTTP + WS server, `hector-server` binary
  src/main.ts              entrypoint: parses argv, dispatches subcommands (serve | migrate | admin)
  src/app.ts               createApp(deps): Hono — mounts middleware and route modules
  src/http/                middleware: request id, security headers, client ip, csrf, rate limit, errors
  src/auth/                tokens, sessions, webauthn flows, auth routes, auth store (hector_auth pool)
  src/routes/              me.ts, admin.ts, ws.ts, health.ts
  src/audit.ts             audit writer
packages/core/             @hector/core — config loader, logger, clock, HttpError
packages/db/               @hector/db — drizzle schema, migrations, pools, withUser, migrate, test db helper
packages/protocol/         @hector/protocol — zod schemas for every request/response body (client <-> api)
packages/testkit/          @hector/testkit — SoftAuthenticator, test app helpers (devDependency only)
deploy/helm/hector/        Helm chart
deploy/kind/               kind cluster config and values
scripts/                   smoke.ts (kind end-to-end)
```

Dependency direction: `api` → `db`, `core`, `protocol`. `db` → `core`. `protocol` depends only on
`zod`. `testkit` → `protocol` (types), never imported by non-test code.

## Configuration

Env vars `HECTOR_*`, parsed once at startup by a zod schema in `@hector/core` (`loadConfig(env)`),
which throws `ConfigError` listing every invalid key. No other module reads `process.env`/`Bun.env`.

| Var | Default | Notes |
|---|---|---|
| `HECTOR_ENV` | `production` | `production` \| `development` \| `test` |
| `HECTOR_PUBLIC_URL` | required | Must be `https:` unless `HECTOR_ENV` ≠ `production`. Origin = URL origin, RP ID = hostname. No path allowed. |
| `HECTOR_HTTP_PORT` | `8080` | |
| `HECTOR_DATABASE_URL_APP` | required for `serve` | role `hector_app` |
| `HECTOR_DATABASE_URL_AUTH` | required for `serve`, `admin` | role `hector_auth` |
| `HECTOR_DATABASE_URL_MIGRATE` | required for `migrate` | role `hector_owner` |
| `HECTOR_DB_POOL_MAX` | `10` | per pool |
| `HECTOR_LOG_LEVEL` | `info` | pino levels |
| `HECTOR_LOG_FORMAT` | `json` | `json` \| `pretty` (pretty is a plain one-line text formatter, no pino transports) |
| `HECTOR_TRUSTED_PROXIES` | empty | comma-separated IPv4/IPv6 CIDRs |
| `HECTOR_RP_NAME` | `Hector` | WebAuthn RP display name |
| `HECTOR_BODY_LIMIT_BYTES` | `1048576` | JSON body cap |
| `HECTOR_RATE_IP_PER_MIN` | `300` | layer-1 limiter refill; burst = same value |
| `HECTOR_SHUTDOWN_DRAIN_MS` | `5000` | readyz 503 before closing |
| `HECTOR_SHUTDOWN_TIMEOUT_MS` | `20000` | |

Each subcommand validates only the keys it needs (`requireFor(config, 'serve')`).

## Logging

pino to stdout, JSON lines. Fields are camelCase (`requestId`, `userId`, `deviceId`). The logger has
`redact` paths for `authorization`, `cookie`, `set-cookie`, `*.token`, `*.accessToken`,
`*.refreshToken`, `*.code`. Never log request bodies of `/api/v1/auth/*`.

## Time

All code takes a `Clock` (`{ now(): Date }`) from deps. `systemClock` and `FakeClock`
(`set`, `advance(ms)`) live in `@hector/core`. Never call `Date.now()`/`new Date()` outside
`@hector/core/clock`, `main.ts` and tests.

## Errors

`HttpError(status, code, message, details?)` in `@hector/core`. One `app.onError` maps it to:

```json
{ "error": { "code": "invite_invalid", "message": "Invite is invalid or expired", "requestId": "…" } }
```

Zod failures → 400 `validation_failed` with `details: issues[]` (path + message only). Unknown
errors → 500 `internal` with a generic message, logged with stack. 404 for unmatched routes → `not_found`.

Codes: `bad_request`, `validation_failed`, `unauthorized`, `session_expired`, `refresh_reused`,
`forbidden`, `csrf_failed`, `not_found`, `conflict`, `payload_too_large`, `rate_limited`,
`invite_invalid`, `challenge_invalid`, `passkey_invalid`, `recovery_invalid`, `last_passkey`,
`internal`.

## HTTP pipeline (order matters)

1. `requestId` — reuse inbound `X-Request-Id` if it matches `^[A-Za-z0-9-]{8,64}$`, else a new UUIDv7-ish random id; echo it in the response header.
2. `securityHeaders` — on every response:
   `Strict-Transport-Security: max-age=63072000; includeSubDomains` (only when public URL is https),
   `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`,
   `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (API responses),
   `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: no-store` on `/api/*`.
3. `clientIp` — resolves the client IP (D11) into `c.var.clientIp`.
4. `ipRateLimit` — layer-1 limiter (02-auth § Rate limits). Not applied to `/healthz`, `/readyz`.
5. `bodyLimit` — `HECTOR_BODY_LIMIT_BYTES` → 413 `payload_too_large`.
6. `csrf` — D7, on `/api/*`.
7. route-level: `requireSession`, `requireAdmin`, auth-endpoint PG rate limits.

## Health and lifecycle

- `GET /healthz` → 200 `{"ok":true}` always (liveness).
- `GET /readyz` → 200 when the app pool answers `select 1` within 1 s and not draining, else 503.
- SIGTERM/SIGINT: mark draining (readyz 503), wait `HECTOR_SHUTDOWN_DRAIN_MS`, stop accepting,
  close WebSockets with code 1001, wait for in-flight requests up to the timeout, close pools, exit 0.

## Testing

- `bun test`. Unit tests next to code as `*.test.ts`. Integration tests (need Postgres) as
  `*.itest.ts`, run by `mise run test:integration` (`bun test --test-name-pattern` is not used;
  the task passes the `*.itest.ts` file glob).
- Integration tests call `createTestDatabase()` from `@hector/db/testing`: a fresh randomly named
  database per test file, migrated, with roles ensured; dropped in `afterAll`. Never share state
  across files; never use the `hector` dev database.
- HTTP tests call `app.request(...)` (Hono) — no listening socket — except WebSocket tests, which
  `Bun.serve` on port 0.
- Passkey flows in tests use `SoftAuthenticator` from `@hector/testkit`.
