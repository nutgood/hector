# AGENTS.md

Guidance for coding agents working in this repository. Read this file in full before every task.

## Zero code comments (most important rule)

Never write a comment that narrates, restates or explains what the code already says. Make the code
self-explanatory with names and small functions instead. The only permitted comment records something
the code *cannot* express: a why, a constraint, or a gotcha. No JSDoc on functions, types or files.
Before finishing, re-read your diff and delete every comment that fails this bar. A task with narrating
comments is a failed task.

## What this is

**Hector** is a self-hosted personal assistant and chat app for one admin plus family, safe to expose on
the public internet. Product spec: `SPEC.md`. Design docs in `docs/design/` are the contract: read the
sections your task names. Plan and task cards: `docs/plan/`. Agents never edit `docs/design/` or `SPEC.md`.

## How to work a task

1. Read your task card, the design sections it lists, and the files it names. Don't read the whole repo.
2. Do exactly the task. Anything out of scope goes in the "Follow-ups" section of your hand-off, not in code.
3. Don't add dependencies outside the task card or `docs/plan/README.md` § Approved dependencies.
   Pin exact versions (no `^` or `~`).
4. Make the task's acceptance commands pass, plus `mise run check`.
5. Finish with the hand-off message: files changed; commands run, with results; follow-ups; deviations from
   the design and why.

## Tooling

- Everything runs through **mise** (`mise.toml`). Tools are pinned there. Use `mise run <task>`:
  - `check`: biome + typecheck + unit tests
  - `test`, `test:integration`, `lint`, `fix`, `typecheck`, `build`
  - `db:generate`: drizzle-kit migration generation
  - `dev:infra:up`: idempotent
- A multi-line mise task that uses bash features (`set -o pipefail`, `[[ ]]`, arrays) must set `shell = "bash -c"`:
  CI runs on Linux, where mise's default `sh` is dash.
- Bun workspaces (`package.json` `workspaces`). Install with `bun install`. Commit `bun.lock`.
- **Shared dev infra:** a compose Postgres on `127.0.0.1:15434`, shared with other agents working in
  parallel. Run `mise run dev:infra:up` (idempotent). **Never** run `mise run dev:infra:down`, `docker compose down`,
  or drop databases you didn't create. If Postgres disappears, run `up` again and retry.
- Use only local Docker on this machine. Never connect to remote hosts, clouds or external services, except
  package registries (npm, GitHub releases) to install pinned dependencies.
- Run tests in the **foreground** with a generous timeout. You will NOT be notified when a background command
  finishes, so never background a command and end your turn.

## TypeScript conventions

- TypeScript strict (`tsconfig.base.json`), ESM, `.ts` imports without extensions inside a package; cross-package
  imports by package name (`@hector/core`).
- No `any`, no non-null `!` assertions, no `@ts-ignore`. Narrow with zod or type guards.
- Functions and modules over classes, except where state is natural (e.g. `FakeClock`, `SoftAuthenticator`).
- Config only through `@hector/core` `loadConfig`. Time only through the injected `Clock`.
- Errors: throw `HttpError` for client-visible failures; never leak internal messages to clients.
- Logging: the pino logger from deps; camelCase fields; never log tokens, codes, cookies or request bodies of auth routes.
- DB: user-scoped access only through `withUser` on the app pool. The auth pool (`hector_auth`) may be imported only by
  `services/api/src/auth/store.ts`, `services/api/src/admin/store.ts`, `services/api/src/audit.ts`,
  `services/api/src/auth/rate-limit.ts`, `services/api/src/chat/sweep.ts`, `services/api/src/memory/embed-sweep.ts`, `services/api/src/inbox/scheduler.ts`, `services/api/src/vault/*`, `services/api/src/cli/*`, and
  (only to read `providers.api_key_enc`) `services/api/src/chat/providers.ts` and
  `services/api/src/routes/providers.ts`, and
  `services/api/src/providers/refresh.ts` (to read `providers.api_key_enc` and update auto-provider `models`), and
  `services/api/src/providers/config-sync.ts` (providers-file upserts and the instance default chain).
- Drizzle: import operators (`sql`, `eq`, `and`, `isNull`, `desc`, …) from `@hector/db`, never from `drizzle-orm` directly; `services/*` don't depend on it. Bind timestamps in raw `sql` as ISO strings cast `::timestamptz` (a `Date` fails in `db.execute`); query-builder values take `Date`.
- Tests: `bun:test`. Table-driven where it fits (`for (const [name, tc] of Object.entries(cases)) test(name, …)`).
  Unit tests `*.test.ts`; Postgres tests `*.itest.ts` using `createTestDatabase()`. Never skip a test to make it pass;
  report the problem instead.
- API contracts: code is the source of truth (D22). Request and response shapes are zod schemas in `@hector/protocol`; never
  hand-write OpenAPI or JSON Schema. Generated artifacts come from `mise run gen` and are never edited by hand.
- Routes: each route module exports `xxxRoutes(deps)` and `xxxRouteSpecs = defineRoutes([...])` (`services/api/src/openapi/route-spec.ts`),
  and both are added to `services/api/src/routes/index.ts`. `coverage.test.ts` fails on any mismatch; run `mise run gen` after changing routes.
- Formatting: Biome (`biome.json`); `mise run fix` formats.

## Commits

Conventional commits, one line, no body, no co-authors. Scopes: `api`, `auth`, `db`, `core`, `protocol`,
`testkit`, `helm`, `kind`, `ci`, `docs`, `build`.

`services/api/src/runners/store.ts` may also import the auth pool for pairing and broker operations.
