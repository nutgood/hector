# 14 · Desktop app and polish (M6)

Scope (SPEC §3, §11 M6): a Tauri macOS app with a menu bar item and a global hotkey, plus a polish pass over logged
follow-ups. Modal runners are deferred until there's an account to test against (user decision, 2026-12-08). Decisions
D63–D67. **Simple first:** the desktop app is a thin native shell around the existing web app served by the user's
Hector server; it adds sign-in hand-off, a tray badge, a hotkey and notifications, and nothing else.

## Decisions

- **D63 · Shell.** `apps/desktop`: Tauri 2 (`@tauri-apps/cli` 2.12.6, `@tauri-apps/api` 2.12.5, Rust `tauri` 2.x
  matching), macOS first.
  - First run shows a small bundled setup page: the server URL (https only, checked with `GET /healthz` (by the shell, redirects off)), saved in
    the app's config. The main window then loads `<server>/` — the same web app browsers get, with cookies.
  - No local copy of the web app, no custom protocol, no Node in the shell.
  - Window state persists (`tauri-plugin-window-state` 2.5.0). Optional start at login (`tauri-plugin-autostart` 2.7.0).
  - Unsigned local builds via `mise run desktop:build` (`.app` + `.dmg`). Signing and notarization wait for an Apple
    developer account.
- **D64 · Sign-in hand-off** (same constraint as D20: passkeys need the system browser).
  - The web app, when it sees it runs inside the desktop shell, shows "Sign in with your browser" on the sign-in page.
  - It creates a PKCE pair, keeps the verifier in `sessionStorage`, and asks the shell (IPC `open_external`) to open
    `<server>/native-signin?challenge=…&redirect=hector-desktop://auth` in the system browser.
  - The passkey ceremony runs there; the server redirects to `hector-desktop://auth?code=…`
    (`tauri-plugin-deep-link` 2.6.3). The shell navigates the webview to `<server>/desktop-signin#code=…`.
  - That page posts `{ code, verifier }` to `POST /api/v1/auth/native/web-session` (same-origin, so the D7 Origin check
    applies), which consumes the code like `/auth/native/token` but answers with `__Host-` cookies for a `web` device
    named "Hector for Mac".
  - An attacker can't log a victim's shell into another account: the verifier never leaves the victim's webview.
- **D65 · Shell bridge.** The shell grants the server's origin (and only it, added at runtime once the URL is set) a
  tiny IPC surface: `open_external(url)` (https only), `set_badge(count)`, `notify()` (content-free), `show_window()`.
  No file system, shell or other plugin access for remote content. The web app talks to it through a small
  `desktop-bridge.ts` that is a no-op outside the shell.
- **D66 · Menu bar and hotkey.**
  - A tray icon with a small badge showing the larger of open blockers and unread inbox items (a blocker is also an
    unread item, so summing would double count), and a menu: Open Hector, New chat,
    Inbox, Pursuits, Quit.
  - A global shortcut (default ⌥Space, `tauri-plugin-global-shortcut` 2.4.1) shows the window focused on a new chat;
    pressing it again hides it. Configurable in the app's own settings page.
- **D67 · Desktop notifications** (answers SPEC §12 "Push for the Tauri app"): no APNs. While the app runs, the web
  app's user WebSocket receives a new `inbox` event (fanned out across API pods with Postgres `NOTIFY`) (item id and priority, no content) and the shell shows a native
  notification ("Needs you" / "New in your inbox", `tauri-plugin-notification` 2.8.1) following the same D46 rules
  the server applies — it only shows what the server marks as pushed. Clicking opens `/inbox/<id>`. Notifications are skipped while the Hector window is focused. When the app isn't
  running, the phone gets the push as before.

## Polish (M6)

Picked from `docs/plan/follow-ups.md`, server and app:
- `GET /api/v1/inbox/:id`; inbox items carry the approval kind; members see that Pursuits are paused.
- Release packaging: the `hector` CLI release archives ship `@playwright/mcp` next to the binary (via
  `HECTOR_PLAYWRIGHT_MCP`), `hector runner browser install` works from the compiled binary, and
  `hector runner browser enable|disable` edits `runner.json`.
- App (web and iOS only; Android is out of scope, user decision 2026-12-08): EAS `projectId` read from app config for
  native push, sheet footers follow the Cancel-leading / primary-trailing convention everywhere, inbox
  detail uses `GET /inbox/:id`.

## Tests

- Server: web-session exchange (cookies set, code single-use, PKCE verified, Origin enforced, rate-limited), the WS
  `inbox` event (content-free, only for pushed items), `GET /inbox/:id` RLS.
- Shell: `cargo test` for URL validation and deep-link parsing; `mise run desktop:build` builds on macOS.
- App: bridge no-op outside the shell; sign-in hand-off helper; notification mapping.
- Screenshots: the setup page, sign-in hand-off page, tray menu (where capturable) and the app inside the shell, at
  the 9/10 bar.
