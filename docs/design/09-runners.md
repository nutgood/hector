# 09 · Runners, tools and trust (M3)

Scope (SPEC §7, §10.2, §11 M3): the runner protocol; `hector pair` and `hector runner install`; k8s pod runners; MCP
hosting; per-runner trust; approvals; omlx inference through a paired Mac; web search and fetch.
Decisions D31–D37. **Simple first:** a single broker pod, JSON over WebSocket, and approvals that wait inside the
running turn.

## Decisions

- **D31 · A broker process owns runner connections.** `hector-server broker` (same binary) runs as its own Deployment
  with `replicas: 1` and `strategy: Recreate`.
  - Runners connect to `wss://<host>/runner/ws`, which the Ingress routes to the broker Service.
  - API pods call the broker over cluster HTTP: `POST /internal/rpc`, with NDJSON streamed back, authenticated by
    `HECTOR_INTERNAL_TOKEN` (generated Secret).
  - This keeps API pods stateless with respect to runners. With one broker pod, no cross-pod routing is needed.
  - If the broker restarts, runners reconnect with backoff, and calls in flight fail with `runner_unavailable`.
- **D32 · Approvals wait inside the turn** (the D24 style). When the policy says "ask", the loop does three things:
  1. it inserts an `approvals` row;
  2. it emits an SSE `approval-request` event;
  3. it polls the row every 1 s for up to 15 min.
  
  On expiry the request counts as denied. In M3, approvals show in the chat and as a badge in the sidebar, and they're
  delivered over the user's WebSocket. **Push delivery comes with M4** (SPEC §11 places push there).
- **D33 · Trust model** (SPEC §7, §10.2):
  - Runner kinds are `sandbox` (k8s pod) and `personal` (paired device).
  - Tool tiers:
    - 1: read
    - 2: write inside the allowed scope
    - 3: external side effects
    - 4: shell on a personal runner, or credentials
  - **Policy:**
    - `sandbox`: tiers 1–3 run without asking, and tier 4 doesn't apply.
    - `personal`: tier 1 runs; tiers ≥ 2 ask, unless the user turned on **bypass approvals**.
    - **Taint guard:** a turn that has consumed untrusted content (web search or fetch results, MCP tools marked
      untrusted, `fs_read` on a personal runner) is *tainted*, and its tier 3–4 calls **always ask**, bypass or not.
  - Admins can set a per-tool override (`allow` or `deny`) in `instance_settings.toolPolicy`.
- **D34 · Runner tokens:**
  - Pairing uses a device-code flow: the runner shows `ABCD-EFGH`, and the user approves it in the app while signed in.
  - The runner gets `hcr_` + 32 bytes, stored hashed, with no expiry, revocable, and rotated on each pair.
  - The runner stores it in `~/.config/hector/runner.json` with mode 0600.
- **D35 · The CLI** is a new workspace `apps/cli` (`@hector/cli`), compiled with `bun build --compile` into one
  `hector` binary for darwin-arm64, darwin-x64, linux-x64 and linux-arm64. Commands:
  - `hector pair <server>`
  - `hector runner run`, which runs in the foreground
  - `hector runner install` and `uninstall`: a launchd agent under `~/Library/LaunchAgents/org.hector.runner.plist`, or
    a systemd **user** unit `~/.config/systemd/user/hector-runner.service`
  - `hector runner status`
  - `hector version`
  
  Self-update is deferred: the broker advertises `latestVersion`, and the CLI prints a notice.
- **D36 · Web search** has an interface and three providers: **Exa** (default), **Brave** and **SearXNG**
  (self-hosted). Parallel and Tavily come later. **Fetch** tries plain HTTP first, then Readability extraction (with
  `linkedom`). SSRF guard: fetch refuses private, loopback and link-local addresses after DNS resolution. Browser
  fetch is M3.5.
- **D37 · k8s sandbox runners:**
  - The API creates them on demand per thread, in namespace `hector-sandbox`.
  - Each one is a Pod running `hector runner run --sandbox` with a pre-minted token, plus a 5 Gi PVC for `/workspace`.
  - They're deleted after 30 min idle by a reaper in the broker. The PVC goes with the thread when the thread is
    deleted.
  - NetworkPolicy: egress goes to the internet and the broker Service only, never to cluster CIDRs or RFC 1918.
  - The API's ServiceAccount gets a Role in `hector-sandbox` allowing pods and PVCs (create, get, delete, list).
    Nothing else.

## Data (migration)

- `runners`:
  - `id`, `owner_id`, `name`, `kind` (`personal` \| `sandbox`), `platform`, `version`
  - `token_hash`
  - `capabilities` text[], `allowed_dirs` text[] (reported by the runner)
  - `shared_with_household` bool
  - `last_seen_at`, `created_at`, `revoked_at`
  - `thread_id` (sandbox only)
  - RLS: owner, or household members when shared (read only), with `hector_auth` used by the broker and pairing.
- `runner_pairings`: `id`, `user_code_hash`, `poll_secret_hash`, `name`, `platform`, `capabilities`,
  `approved_by` null, `runner_id` null, `expires_at` (10 min). Auth pool only.
- `threads` gains `runner_id` null and `cwd` text null.
- `approvals`:
  - `id`, `user_id`, `thread_id`, `message_id`
  - `tool`, `input` jsonb, `runner_id` null, `tier`, `tainted` bool
  - `status` (`pending` \| `approved` \| `denied` \| `expired`), `created_at`, `decided_at`
  - RLS: own rows.
- `users.settings.bypassApprovals` bool.
- `instance_settings` keys: `toolPolicy`, `webSearch` (`{ provider, apiKeyEnc? , baseUrl? }`) and `mcpServers`
  (remote MCP servers run by the control plane, `{ name, url, headersEnc? }`).

## Runner protocol (`packages/protocol/src/runner.ts`, zod, `v: 1`)

Runner → broker after connecting:
```
{ v:1, type:'hello', runnerId, version, platform, capabilities:['shell','fs','mcp','models'], allowedDirs:[...],
  models?: [{ id, baseUrl }], mcp?: [{ server, tools:[{ name, description, inputSchema }] }] }
```

Broker → runner requests, each with an `id`:
- `exec {command, cwd, env?, timeoutMs}`
- `fs.read {path}`
- `fs.write {path, content, mode}`
- `fs.list {path}`
- `mcp.call {server, tool, input}`
- `infer {method, path, headers, body}` (HTTP tunnelled to a local model server)
- `cancel {targetId}`

Runner → broker replies:
- `chunk {id, stream:'stdout'|'stderr'|'body', data}`
- `result {id, ok:true, value}` or `result {id, ok:false, error:{code,message}}`
- `ping` / `pong` every 30 s; 90 s without a pong closes the connection

Limits:
- frames up to 1 MiB
- `fs.read` up to 1 MiB
- `exec` output captured up to 256 KiB per stream (truncated with a marker)
- `exec` timeout defaults to 120 s, with a 30-min maximum

**Runner-side safety (personal):**
- Every path is `realpath`-resolved and must lie inside `allowedDirs`.
- An always-on deny list blocks `~/.ssh`, `~/Library/Keychains`, `**/.env*`, browser profile directories,
  `~/.config/hector` and `~/.gnupg`.
- `exec` runs with `cwd` inside the allowed dirs and a scrubbed env (`PATH`, `HOME`, `LANG` only, plus the runner
  config's `env` allowlist).
- Runner settings can't be changed through the protocol.

## Agent tools (registered when a thread has a runner, or always for web)

| Tool | Tier (personal / sandbox) | Taints |
|---|---|---|
| `shell_run {command, cwd?, timeoutSec?}` | 4 / 2 | no |
| `fs_read {path}` | 1 / 1 | personal: yes |
| `fs_write {path, content, mode}` | 2 / 2 | no |
| `fs_list {path}` | 1 / 1 | no |
| `mcp__<server>__<tool>` | 3 default (admin override) | yes, unless the admin marks the server trusted |
| `web_search {query}` | 1 | yes |
| `web_fetch {url}` | 1 | yes |

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/v1/runners/pair/start` | no session, rate-limited. `{name, platform, capabilities}` → `{pairingId, userCode, pollSecret, expiresAt}` |
| POST | `/api/v1/runners/pair/poll` | `{pairingId, pollSecret}` → `{status:'pending'}` or `{status:'approved', runnerId, token}` (the token is returned once) |
| POST | `/api/v1/runners/pair/approve` | session. `{userCode, name?}` |
| GET | `/api/v1/runners` | list own and shared runners, with `online` from the broker |
| PATCH | `/api/v1/runners/:id` | `{name?, sharedWithHousehold?}` |
| DELETE | `/api/v1/runners/:id` | revoke |
| PATCH | `/api/v1/threads/:id` | gains `runnerId`, `cwd` |
| GET | `/api/v1/approvals?status=pending` | |
| POST | `/api/v1/approvals/:id` | `{decision:'approve'\|'deny'}` |
| GET, PUT | `/api/v1/me/settings` | `{bypassApprovals}` |
| GET, PUT | `/api/v1/admin/settings` | gains `webSearch`, `mcpServers` and `toolPolicy` (secrets write-only) |

SSE gains `approval-request {approvalId, tool, input, tier, tainted, runner}` and
`approval-resolved {approvalId, decision}`. `shell_run` streams `tool-output {id, stream, data}` events, so the UI
can show a terminal panel.

## Inference through a paired Mac

- A runner with the `models` capability reports `models: [{ id, baseUrl }]` from its config, for example omlx at
  `http://127.0.0.1:8000/v1`.
- Pairing (or a `hello` that announces models) upserts a provider row: `kind: openai_compatible`, `runner_id` set,
  name `"<runner name> (local)"`, with those models.
- Calls to that provider go through `createOpenAICompatible({ fetch: runnerFetch(runnerId) })`. `runnerFetch` sends an
  `infer` RPC and turns the streamed `body` chunks back into a `Response`.
- A provider is only offered to users who can use its runner.

## UI (07-ui house style)

- **Settings › Runners:**
  - an `Index` with one row per runner: mono id, name, platform, a `■ online` or `■ offline` status dot, kind badge
    and shared badge
  - each row opens a Sheet with details (capabilities, allowed dirs, version), rename, a household-share switch and
    "Revoke"
  - "Pair a device" opens a Sheet with the `curl … | sh` and `hector pair <server>` instructions, plus a code field;
    entering a code shows the pairing request's name and platform, with "Approve"
- **Settings › Approvals:** a "Bypass approvals" switch with a plain warning that tainted actions still ask.
- **Chat header:** a runner selector (`no runner ▾` / `mac-mini ▾`) and a `cwd` field.
- **Transcript:**
  - Approval cards are square panels with an accent rule. They show the tool, the input (mono), tier, runner and
    "tainted" badge, and carry "Approve" (primary) and "Deny" (danger) buttons.
  - Shell output renders as a mono terminal panel (sunken, line-numbered, scrolls past 20 lines).
  - Web results render as compact source rows.
- **Sidebar:** a pending-approvals count badge.

## Tests and smoke

- Broker and runner, in process:
  - pairing end to end
  - hello
  - exec, with streamed chunks
  - the fs allow and deny lists, including symlink escapes
  - cancel
  - reconnect
  - revoked tokens rejected
- Policy table tests over every combination of tier, kind, bypass and taint.
- An approval that waits, is approved through the API, and the turn continues; denied and expired paths.
- Web tools against a local mock search API and local HTTP pages; SSRF refusals.
- Kind smoke: the broker Deployment is up, an in-cluster sandbox runner pod connects, and a chat turn on a thread bound
  to it runs `shell_run echo hi` and returns `hi`.
