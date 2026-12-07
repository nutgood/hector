# P1 · Chat (M1)

Design: `docs/design/06-chat.md`. Decisions D20, D21, D23–D26. Larger tasks, one review at the end.

### M1-01 · Chat data, secrets, providers and model chain (backend)
- Migration `0003`: `providers`, `threads`, `messages` and `attachments` plus `native_codes` (for M1-04), with RLS and grants as in 06-chat.
- `HECTOR_SECRET_KEY` and `secret-box`.
- Admin providers API, `/models` and `/me/model-chain`.
- Helm: a generated secret key, reused on upgrade; kind and CI values.

### M1-02 · agent-core `streamChat`
- AI SDK providers, the fallback chain, attachments mapping, cancel and usage.
- Tests run against a mock OpenAI-compatible SSE server.

### M1-03 · Threads, attachments and the streaming turn (backend)
- Deps: M1-01, M1-02.
- Threads CRUD, attachments upload and download, the SSE message turn, cancel and the per-user concurrency limit.

### M1-04 · Native sign-in hand-off (backend)
- Deps: M1-01.
- `POST /api/v1/auth/native/code` and `/token`, using the PKCE checks from 06-chat.

### M1-05 · Expo app scaffold and web auth
- `apps/mobile` (Expo SDK 58, expo-router), `api.ts`, invite redeem, sign-in and sign-out on web, plus the `native-signin` page.

### M1-06 · Chat and settings UI
- Deps: M1-03, M1-05.
- Threads list, chat with streaming, model picker, attachments, model-chain settings and admin providers.
- Native sign-in through the hand-off (M1-04).

### M1-07 · Ship the web build and an end-to-end chat
- Deps: M1-06.
- The api serves `dist/web` at `/` with the HTML CSP; the image builds the web export.
- The kind smoke test gains a chat turn against a mock provider pod.

### M1 review
One codex pass, then a fix task.

## UI polish (user: "must be ≥ 9/10 from both Claude and codex")
Design: `docs/design/07-ui.md`, with tokens in `apps/mobile/src/ui/theme.ts`. The dependencies are already added.
- **UI-1 · Foundation:** fonts, `ThemeProvider`, every primitive, and a `/gallery` route.
- **UI-2 · Auth screens:** sign-in, invite, recover and native-signin. Deps: UI-1.
- **UI-3 · App shell and chat:** sidebar on wide screens, stack on phone, thread list, chat, composer, markdown and the model sheet. Deps: UI-1.
- **UI-4 · Settings and providers.** Deps: UI-1.
- **Rating loop:** screenshots at phone and desktop sizes, in dark and light. Claude and codex rate each screen, then a fix task, until both give ≥ 9/10.
