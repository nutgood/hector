# P0 · Foundations (M0)

### P0-00 · Scaffold — DONE (reviewer)
Bun workspaces, mise tasks, Biome, tsconfig, compose Postgres (`pgvector/pgvector:pg17` on 15434 with the
three roles), the approved dependencies, `AGENTS.md`, and the design docs 00–05.

### P0-01 · Core: config, logger, clock, HttpError — DONE
- **Deps:** —
- **Read:** `docs/design/01-architecture.md` § Configuration, Logging, Time, Errors
- **Do:** `packages/core/src/{config.ts,logger.ts,clock.ts,errors.ts,index.ts}`:
  - `loadConfig(env)`, `requireFor(config, command)`, `ConfigError`
  - `createLogger(config)` (pino; redaction; `pretty` is a one-line text formatter)
  - `Clock`, `systemClock`, `FakeClock`
  - `HttpError`, `ErrorCode` union
- **Accept:** table tests for config defaults, overrides, invalid values (every invalid key listed), https enforcement,
  public URL with a path rejected, CIDR parsing; `requireFor` per command; redaction test (logger to a capture stream);
  FakeClock tests.

### P0-02 · DB: schema, RLS, migrations, pools, test databases — DONE
- **Deps:** —
- **Read:** `docs/design/03-database.md` (all), `docs/design/00-decisions.md` D8, D9
- **Do:** `packages/db`:
  - drizzle schema for every M0 table
  - generated migration, plus a custom migration for functions, RLS, policies and grants
  - `createPools`, `withUser`, `migrate`, `createTestDatabase`
  - `drizzle.config.ts`
- **Accept:** `*.itest.ts` proving:
  - migrate is idempotent and safe concurrently
  - `hector_app` without context sees 0 rows
  - user A can't see or update B's passkeys and devices
  - only admin sees invites and all audit events
  - `hector_app` can't read `session_tokens`/`recovery_codes`/`webauthn_challenges`
  - `hector_auth` can't update or delete `audit_events`
  - neither runtime role has `bypassrls`

### P0-03 · Protocol schemas — DONE
- **Deps:** —
- **Read:** `docs/design/04-api.md` (all), `docs/design/02-auth.md` § Flows
- **Do:** `packages/protocol/src/{common.ts,auth.ts,me.ts,admin.ts,index.ts}`: every named schema plus `z.infer` types.
- **Accept:** table tests for each request schema (valid, and each invalid case: bounds, trimming, enums; request schemas are strict, so unknown keys are rejected).

### P0-04 · Testkit: SoftAuthenticator — DONE
- **Deps:** —
- **Read:** `docs/design/02-auth.md` § WebAuthn
- **Do:** `packages/testkit/src/{soft-authenticator.ts,index.ts}`: an ES256 software authenticator that answers
  `PublicKeyCredentialCreationOptionsJSON`/`RequestOptionsJSON` with `RegistrationResponseJSON`/`AuthenticationResponseJSON`
  (attestation `none`, UV+UP flags, a counter, a user handle, and helpers for tampering).
- **Accept:** round trips verified by `@simplewebauthn/server` `verifyRegistrationResponse`/`verifyAuthenticationResponse`;
  the negative cases fail verification (wrong origin, wrong RP ID, wrong challenge, UV unset, tampered signature).

### P0-05 · API skeleton: pipeline, errors, health, lifecycle, `hector-server` entry — DONE
- **Deps:** P0-01, P0-02
- **Read:** `docs/design/01-architecture.md` § HTTP pipeline, Health and lifecycle, Errors; `docs/design/02-auth.md` § CSRF and § Layer 1;
  `00-decisions.md` D7, D11
- **Do:**
  - `services/api/src/{app.ts,deps.ts,main.ts,server.ts}` and `src/http/*`: request id, security headers, client IP,
    in-memory IP limiter, body limit, CSRF, error mapping, 404
  - `/healthz` and `/readyz`; graceful shutdown
  - `main.ts` with `serve` and `migrate`
- **Accept:** unit tests for every middleware (table-driven), the error mapping and readiness; `mise run build` produces `dist/hector-server`.

### P0-06 · Auth core: tokens, auth store, sessions, PG rate limits, audit — 06a DONE (tokens, rate limits, audit); 06b DONE
- **Deps:** P0-05
- **Read:** `docs/design/02-auth.md` § Secrets and tokens, Sessions, Rate limits § Layer 2, Audit; `03-database.md` § Tables
- **Do:**
  - `services/api/src/auth/{constants.ts,tokens.ts,store.ts,sessions.ts,cookies.ts,require-session.ts,rate-limit.ts}`
  - `src/audit.ts`
  - `POST /auth/refresh` and `POST /auth/logout`
- **Accept:** itests for refresh rotation, reuse detection revoking the device, expiry, disabled user, the last-seen throttle,
  the rate-limit SQL (refill, cap, negative backoff, concurrency), and the audit writer swallowing failures.

### P0-07 · Auth flows: invite, login, recovery — DONE
- **Deps:** P0-03, P0-04, P0-06
- **Read:** `docs/design/02-auth.md` § WebAuthn, Flows
- **Do:** `services/api/src/auth/{webauthn.ts,challenges.ts,routes.ts}`; recovery code generation.
- **Accept:** itests driving the full flows with `SoftAuthenticator`:
  - invite is single-use, expires, and races (two concurrent redeems → one wins)
  - challenge reuse is rejected
  - wrong origin is rejected
  - counter regression is rejected
  - a disabled user can't log in
  - rate limits return 429 with `Retry-After`
  - recovery consumes its code
  - the web client gets cookies and no tokens in the body

### P0-08 · Me, admin, audit routes and the admin CLI — 08a DONE; 08b (add passkey, recovery codes) running
- **Deps:** P0-07
- **Read:** `docs/design/04-api.md`, `02-auth.md` § Audit, D12
- **Do:**
  - `services/api/src/routes/{me.ts,admin.ts,audit.ts}`, `src/admin/store.ts`
  - `src/cli/admin.ts` (`hector-server admin invite`)
- **Accept:** itests for each endpoint, including cross-user isolation (404s), last-passkey 409, signout-all, admin-only 403s,
  audit pagination, and the CLI printing the URL.

### P0-13 · Generated OpenAPI document — DONE (P0-13a; every later route module registers specs)
- **Deps:** P0-08
- **Read:** `00-decisions.md` D22, `docs/design/04-api.md`
- **Do:** a route registry in `services/api/src/openapi/` (each route module registers method, path, auth, request and response schemas
  next to its handler) and `scripts/gen-openapi.ts`, which writes `docs/api/openapi.json` (OpenAPI 3.1 from `z.toJSONSchema`). Add mise
  tasks `gen` and `gen:check` (regenerate, then `git diff --exit-code`). `gen:check` joins `check`.
- **Accept:** a test that every mounted Hono route is in the registry and vice versa; `mise run gen:check` is clean.

### P0-09 · WebSocket — DONE
- **Deps:** P0-06
- **Read:** `docs/design/02-auth.md` § WebSocket, § CSRF
- **Do:** `services/api/src/routes/ws.ts`, wired into `server.ts` (Bun `upgrade`), revalidation timer on the injected clock.
- **Accept:** itests on a real `Bun.serve` port 0:
  - hello
  - ping → pong
  - unknown message → 4400
  - an oversized message closes the connection
  - cookie auth with a bad Origin → 403
  - a revoked device is closed with 4401 at the next revalidation

### P0-10 · Image and Helm chart — DONE (chart P0-10a, image P0-10b)
- **Deps:** P0-05
- **Read:** `docs/design/05-deploy.md` § Server binary and image, § Helm chart; `00-decisions.md` D16, D17
- **Do:** `Dockerfile`, `.dockerignore`, and `deploy/helm/hector/**`.
- **Accept:**
  - `docker build` succeeds and the image runs `serve` as non-root
  - `helm lint` passes
  - `helm template` for both postgres modes passes `kubeconform -strict -ignore-missing-schemas`

### P0-11 · kind cluster and smoke test — cluster DONE (P0-11a, `kind:up`, `kind:infra-check`); hector install + smoke pending (P0-11b)
- **Deps:** P0-08, P0-09, P0-10
- **Read:** `docs/design/05-deploy.md` § Local cluster
- **Do:** `deploy/kind/*`, mise tasks `kind:up`, `kind:smoke`, `kind:down` (guarded like `dev:infra:down`), and `scripts/smoke.ts`.
- **Accept:** `mise run kind:up && mise run kind:smoke` green; the hand-off includes the smoke output.

### P0-12 · CI — jobs done (P0-12a); kind job pending (P0-12b)
- **Deps:** P0-11
- **Read:** `docs/design/05-deploy.md` § CI
- **Do:** `.github/workflows/ci.yml`, with actions pinned by SHA.
- **Accept:** `actionlint` clean; every job's commands reproduced locally (except the push and sign steps).
