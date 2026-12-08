# 15 · T3 Code shell (M7)

Decided 2026-12-08 (user): every Hector client moves to the app shell of T3 Code (https://github.com/pingdotgg/t3code,
MIT), looking **as close to T3 Code as its trademark policy allows**. This supersedes `07-ui.md` for all clients.
Decisions D68–D72. Hector's server, API, protocol and the Tauri desktop shell (D63–D67) are unchanged.

## What we may and may not take

- T3 Code's **source code is MIT**: copying files and patterns is fine as long as its copyright and license notice
  ship with Hector (`third-party-licenses/t3code.txt`). Per-file headers aren't required.
- T3 Code's **trademark policy** (`TRADEMARK.md`) protects the names T3 Code / T3 Connect / T3 Tools, the T3 wordmark,
  logos, app icons, brand assets in `assets/`, and "visual trade dress". So:
  - Never ship T3 names, wordmarks, logos, app icons or anything from their `assets/`.
  - Hector keeps its own name, logo mark (the square) and app icon, and its own **accent colour** (amber `#d9a863`
    dark / `#9a6a1e` light). Everything else — layout, components, spacing, radii, neutral palette, typography,
    motion, interaction patterns — follows T3 Code as closely as possible.
  - No text anywhere implies Hector is T3 Code or affiliated with T3 Tools. The about/licenses screen says "includes
    code from T3 Code (MIT)".

## Decisions

- **D68 · Web and desktop client.** A new React DOM SPA in `apps/web`, built from T3 Code's `apps/web` shell:
  - Stack as T3 uses it: React, Vite, Tailwind 4, `@base-ui/react`, TanStack Router, zustand, `lucide-react`,
    `class-variance-authority`, `tailwind-merge`, Inter variable font. Pin the **exact versions T3's `pnpm-lock.yaml`
    resolves** (no `^`/`~`). Built with Bun + Vite in our monorepo (no pnpm, no vite-plus).
  - Copy T3's generic UI kit (`apps/web/src/components/ui/*`), theme tokens (`index.css`), `AppSidebarLayout`, command
    palette, composer and chat-view building blocks, toasts and dialogs, adapting imports. **Not** their Effect runtime,
    Clerk auth, providers, source control, terminals or other coding-agent features.
  - Data comes from Hector's existing API through `@hector/protocol` and a small typed client (D26 holds). Auth stays
    D5–D7 cookies for web.
  - Every current screen is rebuilt in this shell: sign-in/invite/recover, chat (threads, streaming, tool rows,
    approvals, secure/install/takeover cards, attachments, model and runner pickers), inbox, Pursuits, memory, jobs,
    settings (providers, runners, notifications, secrets, integrations, Pursuits), admin, browser live view.
  - The API serves this build as the web app (`HECTOR_WEB_DIR`); the Tauri desktop shell loads it unchanged and the
    `desktop-bridge` moves over.
- **D69 · iOS client.** `apps/mobile` is rebuilt as an iOS-only Expo app following T3 Code's `apps/mobile` patterns:
  native-stack navigation (`@react-navigation/native` + `native-stack`), `@expo/ui` where T3 uses it, Tabler icons, DM
  Sans, T3's spacing and list/sheet patterns, Expo SDK 58 (T3's pinned versions). Its web export is dropped (web is
  D68). Same feature set as D68 minus admin.
- **D70 · Shared client logic.** API clients, stream parsing, formatting helpers and view-models that don't touch UI
  move to `packages/client` (TypeScript, no React Native or DOM imports) so `apps/web` and `apps/mobile` share them.
- **D71 · Navigation model.** T3's: a left sidebar listing threads (grouped by recency, with search and new-chat),
  plus Hector's top-level destinations (Inbox, Pursuits, Memory) as sidebar entries; settings in T3's settings layout;
  a ⌘K command palette for navigation and actions (new chat, jump to thread, open inbox item, switch model/runner,
  settings pages). On iOS, T3's mobile navigation with the same destinations.
- **D72 · UI quality bar.** Unchanged threshold (≥ 9/10 from Claude and codex), but judged against **reference
  screenshots of T3 Code itself**, captured by running T3 Code locally (`/tmp/hector-ui/t3ref-*`, web and iOS where
  possible), on fidelity to T3's design as well as polish.

## Not changing

Server, database, protocol, API contracts (one exception: the inbox now pins every unarchived blocker, read or not,
and the Unread filter includes pending blockers — a blocker is resolved by archiving), the Tauri shell (it loads the new web app), the CLI.
