# Implementation plan

Implementation agents (local qwen, 262k context) do the work, and Claude reviews every task. Tasks are
small by design: about 10 files or fewer and about 800 changed lines or fewer, and the card plus the design
sections and files it lists must fit comfortably in context.

## Process

1. **Dispatch.** The reviewer picks a ready task (all its deps merged) and sends a brief based on the card.
2. **Work.** The agent works on branch `t/<task-id>` in its own worktree and finishes with the `AGENTS.md` hand-off.
3. **Review.** The reviewer checks the diff against the card, the design docs, the zero-comment rule and the
   test quality. The outcome is one of: merge (rebase + fast-forward), a fix task, or a rejection with a stricter brief.
4. **Design drift.** When a task shows a design doc is wrong, the reviewer fixes `docs/design/*`. Agents never do.

Integration branch: `main`. Task branches `t/<id>` are rebased onto `main`, fast-forwarded and pushed, so `main` is always buildable. Each milestone ends with an audit.

## Task card format

```
### P0-07 · Title
- **Deps:** task ids that must be merged first
- **Read:** design sections + existing files
- **Do:** the work
- **Files:** files to create/modify
- **Accept:** commands + specific tests
```

Global definition of done (not repeated on each card): `mise run check` passes; new logic has tests;
integration tests pass when the card touches Postgres; no narrating comments; no unapproved deps; exact
versions pinned.

## Milestones (SPEC §11)

| M | Phase file | Exit criteria |
|---|---|---|
| M0 Foundations ✅ (2026-12-07; one codex review, 3 findings fixed) | [phase-00-foundations.md](phase-00-foundations.md) | `mise run check` + `test:integration` green. Invite → passkey sign-up → login → refresh → reuse detection → devices/revoke → admin invites/users/audit, all tested in-process with `SoftAuthenticator`. RLS isolation tests pass. Image builds. Helm chart lints and renders for both postgres modes. `kind:up` + `kind:smoke` green over TLS. CI workflow covers all of it. |
| M1 Chat ✅ (2026-12-07; one codex review, findings fixed) | [phase-01-chat.md](phase-01-chat.md) | Expo app (web + iOS) signs in (web passkeys, native hand-off), chats with streaming, fallback across providers set by the admin, attachments; web build served by the api; kind smoke includes a chat turn. |
| M2 Memory ✅ (2026-12-08; one codex review, 4 findings fixed) | [phase-02-memory.md](phase-02-memory.md) | Personal and household markdown memory with versions, hybrid recall, memory tools in a multi-step loop, Memory screen. |
| M3 Runners & tools ✅ (2026-12-08; one codex review, 6 findings fixed) | [phase-03-runners.md](phase-03-runners.md) | Pair a Mac or Linux box, run shell/fs/MCP tools with trust and approvals, sandbox pods on k8s, local inference through a paired Mac, web search and fetch. |
| M3.5 Browser ✅ (2026-12-08; review by Claude after codex was filtered, 7 findings fixed; UI codex ≥ 9) | [phase-03b-browser.md](phase-03b-browser.md) | A dedicated per-person Chrome on runners driven by the agent, live view and takeover in the app, headless Chromium in sandboxes. |
| M4 Inbox & scheduling ✅ (2026-12-08; one codex review, 9 findings fixed; UI codex ≥ 9) | [phase-04-inbox.md](phase-04-inbox.md) | Scheduled jobs, watches and heartbeat post to an inbox. Content-free pushes, quiet hours, digests and feedback. |
| M4.5 Vault & self-extension ✅ (2026-12-08; review by Claude, 9 findings fixed; UI codex ≥ 9) | [phase-045-vault.md](phase-045-vault.md) | Secure card and vault, OAuth, egress proxy injecting secrets, integrations built, tested, approved and installed with history and household publishing, skills. Fastmail calendar over CalDAV works end to end in kind. |
| M5 Pursuits ✅ (2026-12-08; review by Claude, 6 findings fixed; UI codex ≥ 9; kind smoke 18/18) | [phase-05-pursuits.md](phase-05-pursuits.md) | The heartbeat starts Pursuits from `interests.md`; they run in their own sandbox within step and time limits, can be stopped or paused globally, and post a deliverable with artifacts; Pursuits screen and admin usage log. |
| M6 Desktop & polish ✅ (2026-12-08; review by Claude, 7 findings fixed; UI codex ≥ 9; kind smoke 18/18) | [phase-06-desktop.md](phase-06-desktop.md) | Tauri macOS app with browser sign-in hand-off, tray badge, global hotkey and notifications; release packaging of the runner browser; app polish (push projectId, sheet footers; Android out of scope). Modal runners deferred. |
| M7 T3 Code shell ✅ (2026-12-08; review by Claude, 11 findings fixed; UI codex ≥ 9 on web and iOS vs T3) | [phase-07-t3-shell.md](phase-07-t3-shell.md) | Web (and Tauri desktop) on a React DOM app built from T3 Code's web shell, iOS on T3 Code's mobile patterns, both as close to T3's look as its trademark policy allows; every screen rebuilt; the Expo web export retired. |
| M8 Providers ✅ (2026-12-08; review by Claude, 2 fixes: stored key pinned to its endpoint, UI overflow logged) | [phase-08-providers.md](phase-08-providers.md) | A fresh install with one provider chats with no chain set; admins test providers, detect models and keep them in sync; providers and the default chain can be declared in a mounted Secret; kind smoke covers a config-declared auto provider. |
| M9 Fast sandboxes | [phase-09-sandbox-pool.md](phase-09-sandbox-pool.md) | Sandboxes run under gVisor; warm bind online < 500 ms p95, cold and resume < 3 s p95 on the real cluster; kind smoke covers warm and cold. |

## M0 lanes

```
P0-01 core ─────┬──► P0-05 api skeleton ──► P0-06 auth core ──┬──► P0-07 auth flows ──► P0-08 me/admin/cli ──┐
P0-02 db ───────┘            │                                ├──► P0-09 websocket ────────────────────────┤
P0-03 protocol ──────────────┼────────────────────────────────┘                                            ├──► P0-11 kind + smoke ──► P0-12 CI
P0-04 testkit ───────────────┘(used by P0-07)                                                              │
                             └──► P0-10 image + helm ────────────────────────────────────────────────────┘
```

## Approved dependencies

Pinned exactly. M3.5 adds `@playwright/mcp` 0.0.86 (apps/cli). M4 adds `croner` 11.1.0, `web-push` 4.0.0, `expo-server-sdk` 8.0.0 (api) and `expo-notifications` 58.1.11 (mobile). M1 adds `ai` 7.1.1, `@ai-sdk/openai-compatible` 3.0.100, `@ai-sdk/openai` 4.0.130, `@ai-sdk/anthropic` 4.0.115 (agent-core only) and Expo SDK 58 packages (apps/mobile). Already declared in the scaffold's `package.json` files:
- `zod` 4.6.7, `pino` 10.4.0, `hono` 4.13.23, `@simplewebauthn/server` 14.1.0
- `drizzle-orm` 0.45.4, `postgres` 4.2.0, `drizzle-kit` 0.31.11 (dev)
- dev: `@biomejs/biome` 2.6.10, `typescript` 7.0.2, `@types/bun` 1.4.5

mise tools: bun 1.4.5, helm 4.3.2, kubectl 1.37.3, kind 0.33.0, kubeconform 0.8.0, actionlint 1.7.12.
Cluster add-ons for kind (pinned in the task): cert-manager, cloudnative-pg, traefik.
