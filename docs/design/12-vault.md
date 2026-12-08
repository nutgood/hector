# 12 · Vault, integrations and skills (M4.5)

Scope (SPEC §7.3, §7.4, §10.3, §11 M4.5): `secrets_request` secure card, the vault, OAuth, an egress proxy that injects
secrets, the integration manifest, building, testing, approving and installing integrations, integration storage,
household publishing, skills. Routines already shipped in M4 (`schedule_create`, `watch_create`). First target: Fastmail
calendar over CalDAV. Decisions D48–D56. **Simple first:** integrations are MCP servers only, they run on dedicated
sandbox pods whose only way out is our egress proxy, and secrets never leave the control plane in plaintext except
inside a request the proxy sends to an allowed host.

## Decisions

- **D48 · Vault.**
  - `secrets` rows: `id`, `owner_id`, `name` (slug, unique per owner), `kind` (`password` \| `api_key` \| `fields` \|
    `oauth`), `value_enc` (AES-256-GCM under `HECTOR_SECRET_KEY`, the D23 key; for `fields` and `oauth` it encrypts a
    JSON object), `allowed_hosts` text[], `integrations` text[] (integration names allowed to use it; empty = none yet),
    `created_at`, `rotated_at`, `last_used_at`, `revoked_at`.
  - The model only sees a handle: `secret://<name>`. Handles are scoped to the turn's user; a handle never resolves to
    another user's secret.
  - Values are write-only from the API, like provider keys. Rotating replaces the value; revoking deletes the value and
    keeps the row for audit.
  - **Redaction:** before a tool result is stored, emitted or given to the model, every decrypted value of the user's
    secrets that is ≥ 6 characters is replaced with its handle. Applies to all tools, not only integrations.
  - Reading or using a secret value is done only by `services/api/src/vault/*` and the egress proxy, through the auth
    pool. Values are never logged.
- **D49 · `secrets_request` secure card.**
  - Agent tool `secrets_request { name, kind, purpose, allowedHosts, fields?, helpUrl?, integration? }`, tier 1, not
    tainting. It creates an approval of kind `secret` (reusing D32/D41), which posts a blocker inbox item and a push.
  - The app shows a **secure card** in the chat and the inbox: purpose, the hosts it will be sent to, a link to
    `helpUrl`, and input fields. Submitting posts the value to `POST /api/v1/secrets/requests/:approvalId` — never
    through chat. That stores the secret and resolves the approval as `approved`; Cancel resolves it as denied.
  - The tool returns only `{ handle: 'secret://<name>' }` or `denied`. An existing secret with the same name is rotated
    when the user submits a new value (the card says so).
  - `allowedHosts` must be concrete hostnames (no wildcards beyond one leading `*.` label, no IPs, no `localhost`).
- **D50 · OAuth.**
  - Generic OAuth 2.0 authorization code with PKCE. The integration manifest declares the provider:
    `{ authorizeUrl, tokenUrl, scopes, clientId, clientSecretName? }`.
  - `secrets_request` with `kind: 'oauth'` makes the card show **Connect** instead of fields. Connect opens
    `GET /api/v1/oauth/start?approval=<id>` (session auth), which redirects to the provider with `state` and PKCE stored
    server-side (5 min, single use). The provider redirects to `GET /api/v1/oauth/callback`, which exchanges the code,
    stores `{ access_token, refresh_token, expires_at, token_type }` encrypted, and resolves the approval.
  - The egress proxy refreshes the access token when it is within 60 s of expiry, under a per-secret advisory lock.
  - Token and authorize URLs must be https and public (SSRF guard).
- **D51 · Egress proxy** (answers SPEC §12 "Egress proxy for secrets"): **our own, in Bun, HTTP(S) only.**
  - A new process `hector-server egress`, its own Deployment and Service, like the broker. It is the only thing
    integration pods can reach besides the broker.
  - Integration pods get `HTTPS_PROXY`/`HTTP_PROXY` pointing at it and an `HECTOR_EGRESS_TOKEN` bound to
    `(user, integration, version)`.
  - Two ways through:
    1. **Injecting (preferred):** the integration calls
       `http://<egress>/fetch?url=<https-url>` with the token, and uses placeholders `{{secret:<name>}}` or
       `{{secret:<name>.<field>}}` anywhere in headers or body; for OAuth secrets `{{secret:<name>.access_token}}`.
       The proxy checks the URL's host against the manifest's `allowedHosts` and the secret's `allowed_hosts`, checks
       the integration is allowed to use the secret, substitutes, sends over TLS, streams the response back, and redacts
       the secret values from the response.
       `{{basic:<name>}}` expands to base64(`username:password`) for a `fields` secret with exactly those two fields
       (HTTP Basic, e.g. CalDAV); responses redact the base64 value and the password, not the username.
    2. **Tunnel (for unmodified community MCP servers):** standard `CONNECT host:443` through the proxy, allowed only to
       the manifest's `allowedHosts`, and the TLS ClientHello's SNI must name the same host. No injection and, for now,
       no secrets: SPEC's environment-variable fallback is deferred until a community server needs it.
  - Both paths resolve DNS once and refuse private, loopback and link-local addresses (the M3 SSRF guard).
  - Non-HTTP protocols (IMAP, SMTP) are deferred; CalDAV is HTTP.
  - Test-only: `egress.testOriginMap` (Helm, empty by default, set only by `deploy/kind`) maps a public origin to an
    in-cluster fake, bypassing the public-address check; the proxy logs a warning when it is set.
  - Every proxied request updates `last_used_at` and writes an audit row (`secret.use`, host, integration, no values).
- **D52 · Integration manifest** (`hector.json`, a zod schema in `@hector/protocol`):
  - `name` (slug), `version` (semver), `description`, `author` (`user` \| `agent`).
  - `tools: [{ name, tier (1–4), description }]`. A tool the server exposes that the manifest doesn't list is not
    offered to the agent.
  - `allowedHosts: string[]`, `secrets: [{ name, kind, purpose, fields?, oauth? }]`.
  - `runtime: { command: 'bun', entry: 'server.ts' }` — integrations are TypeScript MCP servers over stdio run with
    Bun. `runsOn: 'sandbox'` (personal runners are deferred).
  - A permission is anything in `tools[].tier`, `allowedHosts` or `secrets`. **Native plugins are deferred** (answers
    SPEC §12 "Native plugin sandboxing": when they come, they run out of process).
- **D53 · Integration storage** (supersedes SPEC §7.4 "git repo per owner", same reasoning as D27): Postgres with full
  history.
  - `integrations`: `id`, `owner_id`, `name` (unique per owner), `published` (household), `created_at`. Which version
    each user runs lives only in `integration_installs` (the owner included); `runners.integration_id` marks a user's
    integration pod.
  - `integration_versions`: `id`, `integration_id`, `version`, `manifest` jsonb, `files` jsonb (`path → content`,
    ≤ 512 KiB total, text only), `created_by` (`user` \| `agent`), `created_at`. Versions are immutable.
  - `integration_installs`: per user: `user_id`, `integration_id`, `version_id`, `enabled`, `installed_at`. A household
    member installs an owner's published integration and connects their own secrets; secrets are never shared.
  - Diffs are computed on demand between two versions. Rollback = install an older version.
- **D54 · Building, testing and installing.**
  - Agent tools:
    - `integration_search { query }` (tier 1): the user's own, household-published and the bundled catalog
      (`integrations/` in the repo, shipped in the image; first entry `fastmail-calendar`).
    - `integration_write { name, manifest, files }` (tier 2): creates a new draft version; it doesn't install anything.
    - `integration_test { name, version?, tool, input }` (tier 2): launches that version on an integration pod and
      calls one tool; returns the result (redacted). Uses the user's secrets through the proxy, so it can test against
      the real account.
    - `integration_install { name, version? }` (tier 4): creates an approval of kind `install`. **It always asks**, even
      with bypass, admin allow or an untainted turn. The card resolves only through the install route, which installs
      and resolves together. The card describes the manifest in plain English: tools with their
      tiers, hosts, secrets. A new version whose permissions equal the installed version's installs without asking
      (code-only update), except in a tainted turn, where the taint guard still asks; anything that adds permissions asks.
      Catalog entries are copied into the user's integrations on first install or test.
    - `integration_publish { name }` (tier 3): marks it published to the household.
  - Installed integrations' tools appear to the agent as `<integration>__<tool>` with the manifest's tiers. Their
    results taint the turn (they carry outside content).
- **D55 · Integration runtime.**
  - Each `(user, integration)` gets its own on-demand sandbox runner pod (reusing D37), labelled
    `hector.io/role: integration`, with a NetworkPolicy allowing egress only to the egress proxy and the broker, a small
    `emptyDir` workspace (no PVC), and the integration's files written at start. The runner starts the MCP server over
    stdio (the M3 runner MCP path). Idle reaper: 15 min.
  - A version change restarts the pod.
- **D56 · Skills.** Markdown files under `skills/` in the user's personal memory (and household memory). The system
  prompt lists each skill's path and first line; the agent reads one with `memory_read` when relevant and writes or
  edits them with `memory_write`. No new tables or tools.

## Data

- New tables: `secrets`, `oauth_states`, `integrations`, `integration_versions`, `integration_installs`, all with RLS
  (owner, plus household read of published integrations and their versions).
- `approvals.kind` gains `secret` and `install`; `approvals` gains `payload` jsonb (the request: fields, hosts,
  manifest summary — never values).

## API (session)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/secrets` | Name, kind, hosts, integrations, last used. Never values. |
| PUT | `/api/v1/secrets/:name` | Rotate (value in body) or update hosts/integrations. |
| DELETE | `/api/v1/secrets/:name` | Revoke. |
| POST | `/api/v1/secrets/requests/:approvalId` | Answer a secure card with the value(s). |
| GET | `/api/v1/oauth/start`, `/api/v1/oauth/callback` | D50. |
| GET | `/api/v1/integrations` | Own, published and catalog, with installed state. |
| GET | `/api/v1/integrations/:name/versions`, `.../versions/:id/diff?from=` | History and diffs. |
| POST | `/api/v1/integrations/:name/install` | `{ versionId }`: through the same install approval. |
| PATCH | `/api/v1/integrations/:name` | `{ published?, enabled? }` |
| DELETE | `/api/v1/integrations/:name` | Uninstall (own: delete). |

## UI (house style)

- **Secure card:** a square panel with an accent rule, "Hector needs a credential · <purpose>", the hosts in mono, the
  help link, masked inputs, "Save to vault" and Cancel. Clearly visually distinct from chat messages. Also opens from
  the inbox item.
- **Install card:** "Install <name> <version>?" with the plain-English manifest summary (tools with tier labels,
  hosts, secrets), "Install" and "Cancel". Code-only updates show as a small inbox item instead.
- **Settings › Secrets:** an `Index` with name, kind, hosts, used by, last used; rotate (Sheet) and revoke.
- **Settings › Integrations:** installed, household and catalog sections; per integration: versions with diff view
  (mono, added/removed lines), rollback, publish, enable switch, uninstall.

## Tests

- Unit: redaction, placeholder substitution, host matching, manifest permission diff, plain-English summary, OAuth
  PKCE/state handling.
- Integration: secure card round trip (value never in messages/parts/logs); a handle can't resolve another user's
  secret; proxy injects only for allowed hosts and integrations and refuses private addresses; OAuth against a local
  fake provider including refresh; `integration_write → integration_test → integration_install` with the install
  approval asked even with bypass; code-only update auto-installs; rollback; a household member installs a published
  integration with their own secret.
- Kind smoke: the `fastmail-calendar` catalog integration installed for the smoke user, with an app password via the
  secrets API, lists events from an in-cluster fake CalDAV server through the egress proxy; the integration pod can't
  reach the fake server directly.
