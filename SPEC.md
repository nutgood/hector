# Hector — Spec (draft v0.1, 2026-12-07)

> A self-hosted personal assistant and chat app for you and your household. It is its own chat client (no Telegram), it is lightweight to use, and it takes initiative.
>
> CLI: `hector`

## 1. Vision

Hector replaces **Hermes** (too heavy, and you have to talk to it through a third-party chat app) and **Open WebUI** (no real app, no assistant behavior). Think "T3 Code, but for everyday life": a polished first-party client in front of a server that remembers you, runs jobs for you, and **acts proactively**.

### Design values
1. **The app is the interface.** Native apps on phone, web and desktop. Bridges to chat apps are optional plugins, never required.
2. **Proactive by default.** It surfaces things, follows up, and goes off on its own to do useful work for you (Pursuits).
3. **Readable state.** Memory is markdown you can read and edit. Nothing is hidden magic.
4. **Household-scale.** Built for one admin plus family and friends on a trusted server. It is not a SaaS.

### Non-goals
- **Serious coding tool.** It can write and run code ("rename these photos", "fix the typo on my blog"), but it has no worktrees, no diff review UI and no IDE features. That's what T3 Code and Claude Code are for.
- Public multi-tenancy, signup or billing.
- Replacing your notes or task app. It integrates with them through MCP.

## 2. Users & access

- **Roles:** `admin` (you) and `member` (family and friends).
- **Onboarding:** the admin creates an invite link or QR code. The member installs the app and opens the link, which fills in the server URL, creates the account and registers a passkey (see §10). Optional: login with an existing identity provider (OIDC) later.
- **Per-user settings:** model fallback chain, trust and approval policy (including **bypass approvals permanently**), quiet hours, digest schedule, and how proactive the assistant should be.

## 3. Clients

One **Expo** codebase.

| Target | How | Notes |
|---|---|---|
| iOS / Android | Expo app | Native push through Expo Notifications, and actions on the lock screen. |
| Web | Expo web build served by the control plane | Push through Web Push (VAPID). Installable as a PWA. |
| macOS | **Tauri** shell around the web build | Menu bar icon, global quick-ask hotkey, native notifications. |
| CLI | `hector` (Bun) | `hector ask`, `hector pair`, `hector inbox`, admin commands. |

### Main screens
- **Inbox:** scheduled job results, watches and alerts, items the assistant raised on its own, and Pursuit deliverables. Each item can be opened as a thread and has 👍/👎 feedback.
- **Threads:** chat with a model picker, the runner it's bound to (if any), and attachments.
- **Memory:** browse and edit personal and household memory as markdown.
- **Pursuits:** what it's working on, what's done, and controls to stop it.
- **Settings:** models, runners, trust, notifications, invites (admin).

## 4. Architecture

```
          clients (Expo iOS/Android/web, Tauri macOS, hector CLI)
                         │  HTTPS + WebSocket, push
┌──────────────── control plane (Kubernetes) ─────────────────┐
│  api        auth · threads · memory · inbox · settings · WS │
│  agents     agent loop workers (chat turns, jobs, pursuits) │
│  scheduler  cron, watches, heartbeat (jobs in Postgres)     │
│  broker     runner registry + dispatch                      │
│  push       Expo push · Web Push · APNs via Tauri           │
│  Postgres (+ pgvector)   object storage (attachments)       │
└──────────────────────────┬──────────────────────────────────┘
                           │ runner protocol (runners dial OUT over WS)
       ┌───────────────────┼────────────────────┐
  k8s runner pods     Modal sandboxes       paired devices
  (made on demand,    (burst / GPU)         (your Mac: omlx models,
   scale to zero)                            local files, apps)
```

- **Kubernetes from day one.** Deploy with Helm or Kustomize, with Postgres through CloudNativePG or a managed instance. Local development runs on `kind`/`k3d` with the same manifests.
- **Stateless services.** `api`, `agents` and `scheduler` scale horizontally. Coordination happens through Postgres (`SKIP LOCKED` job queue, advisory locks for cron leadership). Redis isn't needed at first.
- **Agent loop runs on the control plane.** `agents` workers call models and send tool calls to runners. Runners only execute: shell, files, MCP servers, and model inference proxying.

### Stack (proposed)
- Bun, TypeScript everywhere. HTTP framework: Hono. Database access: Drizzle with Postgres and pgvector.
- Shared `packages/protocol`: zod schemas for the client↔API and runner↔broker messages.
- Monorepo layout:
  ```
  apps/  mobile (Expo) · desktop (Tauri) · cli (hector)
  services/  api · agents · scheduler · broker · runner
  packages/  protocol · db · ui · agent-core · memory
  deploy/  helm/
  ```

## 5. Models

- **Providers:** any endpoint that speaks the OpenAI API (omlx, llama.cpp, Ollama, LM Studio, vLLM), Anthropic and OpenAI.
- **Models on paired devices.** A paired Mac running omlx registers its models through its runner. Inference is tunneled over the runner connection, so no GPU is needed in the cluster.
- **Fallback chain per user.** For example: `mac/omlx:qwen` → `cluster/vllm:…` → `anthropic:claude-sonnet-5-5`. When the first choice is unavailable it falls back silently, and the UI always shows which model answered.
- **Overrides:** per thread, and per job or Pursuit (e.g. cheap local model for heartbeat checks, a stronger model for a Pursuit).

## 6. Memory

- **Scopes:** `personal/<user>/` (private) and `household/` (every member can read and write). There is no access to someone else's personal memory, ever. This includes the agent acting on someone else's behalf.
- **Format:** markdown files are the **source of truth**. They're stored in Postgres (path, content, version history) so they're the same across pods, and can be exported or synced to a git repo.
- **Standard files:** `about.md`, `interests.md` (used by Pursuits), `preferences.md`, `people.md`, plus anything the agent creates.
- **Recall:** files are chunked into pgvector embeddings and re-embedded when they're written. On each turn the relevant chunks are pulled in, plus a small "always loaded" core (`about.md` and preferences).
- **Writes:** the agent edits memory with tools (`memory.read/write/search`). Every edit is versioned and you can see it in the Memory screen.

## 7. Tools, runners & trust

- **Tools:** built-in tools (memory, inbox, scheduling, web search and fetch) plus **MCP servers**. MCP servers run either in the control plane (remote or HTTP MCP) or on a runner (stdio MCP).
- **Runner kinds:**
  - **k8s pods.** Created on demand for each thread or Pursuit, with a persistent volume for the workspace. Removed when idle.
  - **Modal sandboxes.** For bursts and GPUs.
  - **Paired devices.** `hector pair` shows a code, and you approve it in the app. Runs as a launchd/systemd service.
- **Runner protocol.** The runner opens an outbound WebSocket, authenticates with a token, and advertises its capabilities: `shell`, `fs`, `mcp`, `models`, labels, and its owner. The broker then sends `exec`, `fs.*`, `mcp.call`, `infer`, and `cancel` messages, and gets back streamed output.
- **Trust is set per runner.** Sandbox runners (pods, Modal) run freely. Paired personal devices ask for approval by default. Admins can allow or deny individual tools.
- **User override:** a member can choose **bypass approvals permanently** for their account. Exception: the **taint guard** (§10.2) still applies.
- **Approvals are blockers.** They send a push right away (lock-screen Approve/Deny) and stay in the inbox until resolved.
- **Coding** is a normal thread bound to a runner and a directory. It shows a terminal output panel, and nothing beyond that.

### 7.1 Runner daemon (`hector runner`)

The runner lets agents run things on your own machines, for example a Mac mini in a closet or a Linux box. It's a core part of the product.

- **Packaging:** it's part of the same `hector` binary (a single file compiled with Bun). `hector runner install` registers a launchd service on macOS or a systemd service on Linux. Other platforms can come later.
- **Pairing:** `hector pair` prints a code, you approve it in the app, and the runner is tied to its owner. Owners can optionally share a runner with the household.
- **Networking:** the runner only makes outbound WebSocket connections. It works behind NAT with no port forwarding or Tailscale needed, and reconnects with backoff.
- **Isolation:** it runs **as the user who installed it**. `fs` and the working directory for `shell` are limited to **allowed directories** set in the runner config. A dedicated OS user is not the default, though it could be an option later.
- **Capabilities.** Each one is advertised to the control plane and can be turned off individually:
  - `shell`: run commands, with streamed output.
  - `fs`: read, write and list files within the allowed directories.
  - `mcp`: host stdio MCP servers on the machine.
  - `models`: proxy to local model servers (omlx, llama.cpp, Ollama).
  - `browser`: see §7.2.
  - `macos`: Shortcuts, AppleScript, screenshots (later).
- **Self-update:** the control plane advertises the latest runner version, and the runner updates itself.

### 7.2 Browser on runners

- **Default: a dedicated, persistent Chrome.** The runner starts and manages its own Chrome with one profile per household member, using a separate user data directory. It runs visibly, not headless, so logins persist. The agent drives it over CDP, through Playwright, Chrome DevTools MCP, or our own wrapper.
- **Optional: attach to your everyday browser.** This should support Chrome and other browsers built on Chromium (Brave, Arc, Edge and others), and possibly others. Constraints:
  - Recent Chrome versions block `--remote-debugging-port` on the default profile. Attaching to the real everyday profile will probably need a **Hector browser extension** that bridges to the runner, the way BrowserMCP and Claude in Chrome work.
  - Safari has no CDP. `safaridriver` only runs isolated automation sessions without your logins. Safari attach would need a Safari Web Extension. Defer it.
  - Firefox: WebDriver BiDi, later.
- **Live view and takeover:** when the agent hits a login, 2FA or CAPTCHA, it pauses and sends a blocker push saying "needs you". The app opens a live view (CDP `Page.startScreencast` plus input forwarding). The user takes over, then hands control back. The live view is also available on demand to watch the agent work.
- **Sandbox runners** (k8s, Modal) get a headless Chromium that's thrown away afterwards. They're for research that doesn't need a login.

### 7.3 Secrets vault

- **How the agent gets a credential.** It calls `secrets.request({ name, kind, purpose, integration, allowedHosts, helpUrl })`. The app shows a **secure card that isn't part of the chat**, and also sends a blocker push. The value is sent from the client directly to the vault endpoint and never travels through the conversation.
- **The model only ever sees a handle**, for example `secret://<user>/fastmail/app-password`. Plaintext never appears in transcripts, model context, tool results or logs. Tool output is also scanned for known secret values and redacted.
- **Kinds of secret:** passwords and API keys, multi-field credentials (e.g. a host, username and password together), and **OAuth**. For OAuth, the agent starts the flow, you sign in with the provider, and the vault stores and refreshes the tokens.
- **Binding:** each secret is tied to an owner, the integrations allowed to use it, and **allowed hosts**. Secrets are injected only when the integration runs. Preferred design: an **egress proxy** inserts credentials into outbound requests to the allowed hosts, so even the integration's own code never holds the plaintext. Fallback: environment variables in an integration sandbox that can only reach those hosts.
- **Management:** a Secrets screen lists each secret's name, what uses it and when it was last used. You can rotate or revoke any secret. Values can't be read back from the app once they're saved.

### 7.4 Integrations & self-extension

The goal: say "connect to my Fastmail calendar" and it just works.

1. **Find.** It looks in your own and the household's catalog, then known MCP servers. If nothing fits, it **writes an integration itself**.
2. **Credentials.** It uses `secrets.request` (§7.3) to get an app password or start OAuth, including a link to where you create the credential.
3. **Build and test** in a sandbox runner against your real account.
4. **Review and install.** An approval card describes the manifest in plain English. Installing, and anything that adds permissions, **always** needs approval, even with bypass. Updates that only change code and keep the same manifest install automatically, and you can roll them back.
5. **Run.** The integration runs in its own sandbox, and network policy only lets it reach the hosts in its manifest.

**Format: both kinds**
- **MCP servers**: the tools themselves. This also means community MCP servers work without changes.
- **Native plugins** (TypeScript): for deeper hooks, such as inbox sources, watches and triggers, custom UI cards in the app, and handlers for the OAuth flow.
- Both kinds carry the same **manifest** (`hector.json`), which lists:
  - Name, version, author (the user or the agent).
  - Tools, and the risk tier of each.
  - Allowed hosts, and the secrets it needs.
  - Where it can run: sandbox only, or a personal runner too (e.g. for something that controls a local app).

**Storage and sharing**
- Integrations live in a **git repo per owner**, managed by the control plane, so you get history, diffs and rollback.
- The **person who builds it owns it** and can **publish it to the household**. Other members install it and connect their *own* credentials. Credentials are never shared.

**Other ways it improves itself** (no code involved)
- **Skills and playbooks:** markdown instructions it writes for itself, e.g. `skills/book-resy.md`. They're stored next to memory and loaded when relevant. You can edit them.
- **Routines and watches:** it can create scheduled jobs and watches when it sees they'd help. They appear in the inbox ("I set up a weekly check for X") and can be undone in one tap.
- **Out of scope:** changing its own system prompt, routing or core codebase.

### 7.5 Web search & fetch

- **Built-in tools:** `web.search` and `web.fetch`, which can be used in every thread and Pursuit.
- **Pluggable providers:** **Parallel** and **Exa** (default: they top the independent accuracy benchmarks and Parallel is very cheap), **Brave** (independent index, about $5 per 1,000 searches), **Tavily**, and self-hosted **SearXNG** (free and private).
- The admin configures a default provider plus a fallback chain. Users can override them.
- **Fetch order:** the provider's page-extraction API first (Exa contents, Parallel extract), then a plain HTTP fetch with readability extraction, then the runner's browser for pages that need JavaScript or a login.
- **Cost:** usage is logged per user and per Pursuit. Pursuits use the cheapest provider tier by default.

## 8. Inbox, notifications & scheduling

- **What goes in the inbox:** scheduled job results, watch and alert triggers, items the assistant raised on its own, Pursuit deliverables, and approvals and other blockers.
- **What is a push vs. a digest:**
  - **Blockers** (approvals, questions it needs answered): push right away, but respect quiet hours unless urgent.
  - **Everything else:** goes into a digest (1–2 a day, schedule set by the user) unless it's flagged as time-sensitive.
- **Anti-spam:** all four measures, combined.
  - 👍/👎 feedback on every item, written into memory (`preferences.md`) so it shapes what gets surfaced later.
  - A daily budget of unprompted pushes.
  - Quiet hours.
  - Digests by default.
- **Scheduler:** cron jobs (e.g. "morning brief at 7:30"), **watches** (check a URL, inbox or feed and trigger on a condition), and the **heartbeat**. Jobs are stored in Postgres and run by `agents` workers.

## 9. Proactivity & Pursuits

### Signal sources
1. **Heartbeat:** every N hours, it reviews memory, recent threads, calendar and the open loops it knows about.
2. **Connected sources:** events from email, calendar, RSS and other MCP integrations.
3. **Conversation follow-ups:** "remind me…", "I should…", and questions that never got answered, all extracted into open loops.
4. **Household signals:** changes to household memory that are relevant to you.
5. **Interests:** `interests.md`, built up from conversations and feedback.

### Pursuits
A **Pursuit** is a background project the agent starts on its own, because it saw an opportunity to be useful based on what you care about. Examples: research, a small tool or prototype, tracking something down, working on a problem you mentioned you're curious about.

- **Started by** the heartbeat or by interest analysis. There's no pitch and no approval step: it **just does it and shows you the result**.
- **Allowed without asking:** web research, building in a sandbox runner, and starting further Pursuits from the results.
- **Where Pursuits run (set per user):** in a **sandbox** (k8s or Modal) by default. Users can instead let Pursuits run on any of their runners, or **assign one specific machine** to all Pursuits (e.g. "the Mac mini"). The taint guard still applies on personal runners.
- **Not allowed without asking:** external actions (email, posting, purchases, contacting people). These go through the normal approval and trust rules.
- **Cross-user:** may use **household memory only**, never another member's personal memory.
- **Output:** an inbox item that says "Noticed X → did Y → here it is", with artifacts attached and a thread to continue in. 👍/👎 updates `interests.md`.
- **Light safeguards (keep it simple):**
  - A maximum number of Pursuits running at once per user.
  - A maximum duration and step count per Pursuit.
  - Prefers local models.
  - A global kill switch, plus a "Stop" button on each Pursuit.
  - Admins can see a usage log.
  - Fine-grained budgets are deferred.

## 10. Security

**Goal:** it is safe to expose **directly on the public internet**, with no VPN or access proxy required, and to let family members use it from anywhere. Cloudflare Access or Tailscale in front is supported but optional.

The **threat model** covers:
1. Strangers on the internet: credential attacks, scanning, abuse of the API.
2. One household member reaching another's data.
3. Untrusted content (web pages, email, documents) **injecting instructions** into an agent that has shell, browser and messaging tools. This is the highest risk.
4. A runner or the control plane being compromised and used to move into the other.

### 10.1 Perimeter
- **Passkeys only** (WebAuthn), Face ID or Touch ID on devices. No passwords. Recovery codes are generated at signup.
- Sessions are tied to the device, short-lived, and refreshed with refresh tokens that rotate. The device list lets you revoke any session.
- New sessions and new passkeys show up in the audit log and send a notification.
- **Invites** can be used once, expire within 24 hours, and are tied to a name or email. Redeeming one requires registering a passkey. Only admins can create invites.
- **Transport:**
  - TLS only (cert-manager), HSTS, secure same-site cookies.
  - Strict CORS, CSRF protection, a CSP on the web app.
  - WebSockets authenticated with the session.
- **Abuse protection:** rate limits per IP and per account, backoff on failed authentication, request size limits.
- **Ingress exposes only** the API and the web app. Postgres, the internal services and the broker's admin surface are never public.
- **Push notifications carry no content** ("Hector needs you"). The details are fetched after the app authenticates.

### 10.2 Agent safety (prompt injection)
- **Taint tracking:** a turn or Pursuit that has taken in untrusted content is marked *tainted*. Untrusted content means web search or fetch results, the browser, email, inbound messages, and files it didn't write.
- **Tool risk tiers:**
  1. Read.
  2. Write within allowed scope.
  3. External side effects: sending, posting, buying, contacting people.
  4. Shell on personal runners, or access to credentials and secrets.
- **Taint guard:** in a tainted context, tier 3–4 actions **always require approval, even for users who bypass approvals**. Bypass applies to untainted turns.
- **Personal runner limits:**
  - Allowed directories.
  - A deny-list that's always enforced: `~/.ssh`, keychains, `.env*`, browser profile directories, the runner's own config and credentials.
  - No way to change runner settings from the agent.
- **Browser:** the agent's Chrome profiles are separate from everyday profiles. Attaching to an everyday browser is opt-in per runner.
- **Sandboxes:** network policies block access to the cluster and to private (RFC 1918) networks, and nothing persists past the Pursuit or thread.
- **Pursuits** run in sandboxes by default, configurable as described in §9.

### 10.3 Isolation & data
- **Tenant isolation:** every query is filtered by user ID, with **Postgres row-level security** as a second safety net. Household memory is the only scope shared across users.
- **Runners** belong to one user. Sharing a runner with the household is an explicit choice by its owner. A shared runner still never gets another user's credentials.
- **Runner credentials:** issued per runner, rotated, and revocable from the app. Pairing needs a short code *plus* approval in an already signed-in app. Runners never accept inbound connections.
- **Secrets** (provider API keys, MCP credentials, runner tokens) are encrypted at rest with a key the cluster manages (KMS or sealed key). They're never sent to models and never shown in logs. Each secret is tied to specific hosts and integrations (§7.3).
- **Installing an integration, or granting it more permissions, is a tier 4 action.** It always needs approval, regardless of bypass or taint.
- **Backups** are encrypted. Memory, threads and attachments can be exported per user, and deleting an account removes the user's data.

### 10.4 Audit & ops
- **Audit log:** logins, new devices and passkeys, invites, runner pairing and revocation, approvals, every tool call on a personal runner, and admin actions. Users see their own entries; the admin sees everything.
- **Supply chain:** dependencies are pinned, images are signed, the runner is updated with signed releases, and only MCP servers the admin has approved can run on sandbox runners.
- **Kill switches:** pause all agents, revoke all runners, sign out everywhere.

## 11. Milestones

The MVP is **M0–M5** (the point where Hermes and Open WebUI get switched off).

| # | Milestone | Done when |
|---|---|---|
| M0 | **Foundations** | Monorepo, Helm chart, Postgres with RLS, passkey sign-in, sessions and devices, invites, TLS ingress, rate limits, audit log, CI, deploys to the cluster and to kind. |
| M1 | **Chat** | Expo app (iOS/web), threads, streaming, provider registry, fallback chain, attachments. |
| M2 | **Memory** | Personal and household markdown memory, pgvector recall, memory tools, Memory screen. |
| M3 | **Runners & tools** | Runner protocol, `hector runner install` and `hector pair` (macOS and Linux), k8s pod runners, MCP hosting, per-runner trust, approvals with push, omlx inference through a paired Mac, web search and fetch providers. |
| M3.5 | **Browser** | Dedicated persistent Chrome on runners, one profile per person, live view and takeover in the app, headless Chromium on sandbox runners. |
| M4 | **Inbox & scheduling** | Scheduler, cron jobs, watches, heartbeat, inbox, push (Expo and Web Push), digests, quiet hours, feedback. |
| M4.5 | **Vault & self-extension** | `secrets.request` secure card, vault, OAuth, egress proxy that injects secrets, manifest format, building, testing, approving and installing integrations, git storage for integrations, household publishing, skills, routines. First target: Fastmail calendar (CalDAV). |
| M5 | **Pursuits** | Interest model, starting Pursuits, sandboxed execution, deliverables, safeguards, Pursuits screen. |
| M6 | Desktop & polish | Tauri macOS app (menu bar, hotkey), Modal runners, Android polish. |
| Later | — | Voice, chat-app bridges, OIDC, file/RAG library, git sync for memory, finer budgets. |

## 12. Open questions

- **Memory storage:** keep markdown in Postgres (proposed), or in per-user git repos on a volume?
  - *Decided (D27):* Postgres, with full version history and zip export. Git sync stays "Later".
- **Agent loop:** write our own loop on top of the provider SDKs, or reuse an existing agent runtime?
  - *Decided (D21):* Vercel AI SDK v7 (`ai` 7.1.1 plus `@ai-sdk/*`) as the provider and MCP layer, plus a thin loop of our own in `packages/agent-core`, so every tool call passes our policy gate. Confirmed by hands-on Bun spikes against AI SDK, pi-mono and LangGraph.
- **Egress proxy for secrets:** build our own (Bun) or adapt an existing one? How do we handle protocols other than HTTP (IMAP, CalDAV over HTTP is fine)?
  - *Decided (D51):* our own Bun proxy, HTTP(S) only: placeholder injection for integrations, a host-restricted CONNECT tunnel for unmodified MCP servers. Non-HTTP protocols are deferred.
- **Native plugin sandboxing:** native plugins hook into the control plane (inbox sources, UI cards). Should they run out of process (in a sandbox pod that talks over RPC) so a plugin can't touch control-plane memory?
  - *Decided (D52):* native plugins are deferred past M4.5; when they come, they run out of process. M4.5 integrations are MCP servers only.
- **Attaching to the everyday browser:** build our own extension bridge, or reuse an existing one (BrowserMCP, mcp-chrome)?
- **Integrations for the first connected sources:** email (IMAP vs. Gmail), calendar (CalDAV vs. Google)?
  - *Decided (M4.5):* calendar over CalDAV first (Fastmail). Email waits for non-HTTP egress or a JMAP/Gmail API integration.
- **Push for the Tauri app:** native macOS notifications through a WebSocket that stays connected, or a proper APNs setup?
  - *Decided (D67):* the WebSocket, while the app runs; no APNs. Content-free like other pushes.
- **Cleaning up Pursuit artifacts:** how long sandboxes and workspaces are kept after a Pursuit finishes.
  - *Decided (D62):* the sandbox pod is removed when the Pursuit ends and its workspace PVC 7 days later; attachments and the thread stay until the user deletes them.

## 13. Decisions

Implementation decisions are numbered (D1, D2, …) and recorded in [`docs/design/00-decisions.md`](docs/design/00-decisions.md), together with the design docs they bind (`docs/design/`). When a decision answers a §12 open question, the answer is also written under that question above.
