# P6 · Desktop and polish (M6)

Design: `docs/design/14-desktop.md`. Decisions D63–D67. Modal runners are deferred. New approved dependencies:
`@tauri-apps/cli` 2.12.6, `@tauri-apps/api` 2.12.5, Rust `tauri` 2 with `tauri-plugin-deep-link` 2.6.3,
`tauri-plugin-global-shortcut` 2.4.1, `tauri-plugin-notification` 2.8.1, `tauri-plugin-window-state` 2.5.0,
`tauri-plugin-autostart` 2.7.0, `tauri-plugin-opener` 2.7.3 (matching JS packages where needed); `expo-file-system`
and `expo-sharing` (the versions Expo SDK 58 picks). One review.

- **D-01 · Server for desktop:** `POST /api/v1/auth/native/web-session`, the `/desktop-signin` page route in the web
  app, the WS `inbox` event, `GET /api/v1/inbox/:id`, approval kind on inbox items, a `pursuitsPaused` flag members
  can read.
- **D-02 · Tauri shell:** `apps/desktop` per D63–D67, the web-app `desktop-bridge.ts`, setup and settings pages,
  `mise run desktop:build`, screenshots. Deps: D-01.
- **D-03 · Release packaging:** `@playwright/mcp` shipped next to the `hector` binary, `hector runner browser
  install|enable|disable` from the compiled binary.
- **D-04 · App polish:** Android attachments, EAS `projectId`, sheet footer convention, inbox detail via GET.
  Deps: D-01.
- **M6 review.**
