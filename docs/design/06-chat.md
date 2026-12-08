# 06 · Chat (M1)

Scope (SPEC §11, M1): Expo app (iOS and web), threads, streaming, a provider registry, a fallback chain and attachments.
Decisions D20, D21, D23–D26. Keep it simple: there are no tools in M1, so the loop is a single streamed model call.

## Data (migration `0003`, all tables with RLS like M0)

| Table | Columns | RLS (`hector_app`) |
|---|---|---|
| `providers` | `id`, `name` (1–80), `kind` (`openai_compatible` \| `openai` \| `anthropic`), `base_url` (null for openai/anthropic), `api_key_enc` bytea null, `models` text[] (model ids the admin enabled), `enabled` bool, `created_at` | select: everyone (the API never returns `api_key_enc`); insert, update and delete: `hector_is_admin()` |
| `threads` | `id`, `user_id` → users cascade, `title` (≤ 200, default `New chat`), `model` text null (thread override, `providerId/modelId`), `created_at`, `updated_at` | all: `user_id = hector_uid()` |
| `messages` | `id`, `thread_id` → threads cascade, `user_id`, `role` (`user` \| `assistant`), `content` text, `attachment_ids` uuid[], `model` text null (the one that answered), `status` (`complete` \| `streaming` \| `error` \| `cancelled`), `error` text null, `usage` jsonb null, `created_at` | all: `user_id = hector_uid()` |
| `attachments` | `id`, `user_id`, `name`, `media_type`, `size`, `data` bytea, `created_at` | all: `user_id = hector_uid()` |

User fallback chain: `users.settings.modelChain: string[]` of `providerId/modelId`, at most 5 entries.
Validated against enabled providers and models on write.

## Secrets (D23)

`packages/core/src/secret-box.ts`: `seal(plaintext, key)` and `open(sealed, key)` use AES-256-GCM through WebCrypto,
laid out as `version(1) ‖ iv(12) ‖ ciphertext+tag`. `HECTOR_SECRET_KEY` is base64 of 32 bytes, and `serve` requires it.
Keys are write-only in the API: responses carry `hasApiKey: boolean`, never the key.

## Model layer (`packages/agent-core`, the only package that imports `ai` / `@ai-sdk/*`)

```ts
type ModelRef = { providerId: string; modelId: string };
type ProviderConfig = { id: string; kind: 'openai_compatible' | 'openai' | 'anthropic'; baseUrl: string | null; apiKey: string | null };
type ChatMessage = { role: 'user' | 'assistant'; content: string; attachments: { mediaType: string; data: Uint8Array; name: string }[] };
type StreamEvent =
  | { type: 'start'; model: string }
  | { type: 'delta'; text: string }
  | { type: 'finish'; model: string; usage: { inputTokens: number | null; outputTokens: number | null } }
  | { type: 'error'; message: string };
function streamChat(input: { chain: ModelRef[]; providers: Map<string, ProviderConfig>; system: string; messages: ChatMessage[]; signal: AbortSignal; fetch?: typeof fetch }): AsyncIterable<StreamEvent>
```

- Each `ProviderConfig` maps to `createOpenAICompatible`, `createOpenAI` or `createAnthropic`, with `fetch` passed through. M3 uses that `fetch` hook to tunnel through runners.
- Fallback: try the chain in order. An error **before the first text delta** moves on to the next model (`start` is emitted only for the model that produces output). An error after output has started ends the turn with `error`, with no fallback, because the output already went to the user. `maxRetries: 0`.
- `model` is `providerId/modelId` of the model that answered.
- Attachments: images become image parts; text and PDF become file parts. A provider that rejects them fails before its first delta, so the chain falls back.

## HTTP API (all under `requireSession`, specs registered, D22)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/models` | enabled `{ id: 'providerId/modelId', providerName, modelId }[]` |
| GET, PUT | `/api/v1/me/model-chain` | `{ chain: string[] }` (1–5 entries, each enabled) |
| GET, POST | `/api/v1/admin/providers` | admin; POST `{ name, kind, baseUrl?, apiKey?, models[], enabled }` |
| PATCH, DELETE | `/api/v1/admin/providers/:id` | admin; `apiKey: null` clears the key, an absent `apiKey` keeps it |
| GET, POST | `/api/v1/threads` | list (by `updated_at desc`) and create `{ title?, model? }` |
| GET, PATCH, DELETE | `/api/v1/threads/:id` | GET returns the thread plus its messages |
| POST | `/api/v1/attachments` | multipart, one file, ≤ 10 MiB, `image/*`, `text/*` or `application/pdf` → `{ id, name, mediaType, size }` |
| GET | `/api/v1/attachments/:id` | raw bytes with the stored media type and `Content-Disposition: attachment` |
| POST | `/api/v1/threads/:id/messages` | body `{ content, attachmentIds[] }` → **SSE** (`text/event-stream`) |
| POST | `/api/v1/threads/:id/cancel` | cancels this user's in-flight turn on that pod; best-effort |

Message turn:
1. In one transaction, insert the user message and an assistant message with status `streaming`.
2. Build the chain: thread `model` first, then the user chain, de-duplicated.
3. `streamChat`, forwarding each event as an SSE `data:` line with the `StreamEvent` JSON.
4. Persist the assistant `content`, `model`, `usage` and `status` when it finishes, throttled to a write every 1 s while streaming.
5. If the client disconnects, the turn keeps running to the end (D24).

A per-user limit of 2 concurrent turns **per pod** returns 429. It's a safety valve, not a quota, so with 2 replicas a user can have up to 4 turns at once.
The chain is filtered against the providers and models that are enabled when the turn starts.
Clients see a fixed provider error message (`The model provider returned an error`); details go only to the server log, as status and provider id, never the raw message.
Assistant rows still `streaming` more than 15 minutes after creation are marked `error` (`Interrupted`) by a sweep at startup and every 5 minutes. Titles: the first user message, truncated to 60 characters.
The SSE body is not JSON, so its OpenAPI response is declared as `text/event-stream` with the `StreamEvent` schema as documentation.

## Native sign-in hand-off (D20)

1. The app generates `verifier` and `challenge = base64url(sha256(verifier))`, then opens
   `${server}/native-signin?challenge=…&redirect=hector://auth` with `expo-web-browser` `openAuthSessionAsync`.
2. That web page (part of the web app, `apps/web` since M7) signs in with passkeys using the normal web flow (cookies), then calls
   `POST /api/v1/auth/native/code { challenge, redirect }`. The server stores a one-time code (5 min, hashed) bound to the
   challenge and the user. `redirect` must be exactly `hector://auth`.
3. The page navigates to `hector://auth?code=…`.
4. The app calls `POST /api/v1/auth/native/token { code, verifier, device }`, which checks the challenge, consumes the code
   and returns a `native` session (tokens in the body), as login does.

## Client

> Since M7 (`15-t3-shell.md`): web and desktop are `apps/web` (React DOM on T3 Code's shell, built with Vite into
> `apps/web/dist`, served by the api at `/`); iOS is `apps/mobile` (Expo, iOS only). Shared logic lives in
> `packages/client`. The M1 description below is kept for the record.

- Screens: `sign-in`, `native-signin` (web only), `invite` (reads the `#hci_` fragment), `(app)/threads`, `(app)/threads/[id]`,
  `(app)/settings` (model chain; Providers for admins only).
- Web: `@simplewebauthn/browser` and cookie session. Native: hand-off, with tokens in `expo-secure-store`.
- API: `apps/mobile/src/api.ts`, a typed `fetch` wrapper over `@hector/protocol` schemas, with single-flight refresh on 401 (D5).
  SSE is read with `fetch` plus a stream reader on both web and native.
- Web build (M1–M6): `expo export -p web` into `dist/web`; since M7, `bunx vite build` in `apps/web`. The api serves it at `/` with SPA fallback; `/api/*` stays the API.
  CSP for HTML responses: `default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'`.
- UI: plain React Native components, with no design-system dependency in M1.

## Tests

- agent-core: a mock OpenAI-compatible SSE server (as in the spikes) covering streaming, fallback before the first delta, no fallback after it, cancel and usage.
- API itests: providers CRUD (admin-only, key never returned), chain validation, thread isolation (B can't read A's thread), and an SSE turn against the mock server.
- Client: typecheck plus a smoke test of `api.ts`. The kind smoke test gets one chat turn against a mock provider pod.
