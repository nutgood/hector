# P7 · T3 Code shell (M7)

Design: `docs/design/15-t3-shell.md`. Decisions D68–D72. Supersedes `07-ui.md`. Approved dependencies: the packages
T3 Code's `apps/web` and `apps/mobile` use for the pieces we copy, at the exact versions its `pnpm-lock.yaml` resolves
(each task lists what it adds). Every UI task is held to D72.

- **T-00 · Reference and inventory:** run T3 Code locally and capture reference screenshots (web: sidebar, chat,
  composer, command palette, settings, dialogs, empty states, light/dark; iOS simulator if feasible); write an inventory
  mapping each Hector screen to the T3 component(s) it should be built from.
- **T-01 · Web scaffold:** `apps/web` (Vite, Tailwind 4, base-ui, router, zustand), T3's UI kit and tokens with Hector
  branding, `AppSidebarLayout`, auth pages, API client, `packages/client` (D70), desktop bridge, served by the API.
- **T-02 · Web chat:** threads in the sidebar, chat view, composer, streaming, tool rows, approval/secure/install/
  takeover cards, attachments, model and runner pickers, command palette. Deps: T-01.
- **T-03 · Web inbox, Pursuits, jobs.** Deps: T-01.
- **T-04 · Web memory, settings, admin, browser live view.** Deps: T-01.
- **T-05 · Cut over:** the API serves `apps/web`; the Expo web export, its screenshots scripts and docs are retired;
  kind smoke and Tauri use the new app. Deps: T-02–T-04.
- **T-06 · iOS shell:** `apps/mobile` rebuilt on T3's mobile patterns (navigation, auth hand-off, chat). Deps: T-01
  (`packages/client`).
- **T-07 · iOS inbox, Pursuits, memory, settings.** Deps: T-06.
- **M7 review** (code) and the D72 UI rating.
