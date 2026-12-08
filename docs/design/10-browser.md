# 10 · Browser on runners (M3.5)

Scope (SPEC §7.2, §11 M3.5): a dedicated persistent Chrome on runners, one profile per household member; live view
and takeover in the app; headless Chromium on sandbox runners. Decisions D38–D41. **Simple first:** the browser is a
runner-managed Playwright MCP server, so tools, approvals and taint reuse the M3 plumbing.

## Decisions

- **D38 · The browser is an MCP server that the runner manages.**
  - A runner with the `browser` capability launches `@playwright/mcp` (pinned) over stdio, the same way as a
    configured MCP server.
  - It runs one instance per household member who uses it, each with its own persistent profile:
    `--user-data-dir <runnerData>/browser/<userId>`.
  - On personal runners it runs **headful**, so logins persist and you can watch. On sandbox runners it runs
    **headless**, with a throwaway profile on the thread's PVC.
  - Browser binary: system Chrome if it's installed (`--browser chrome`), otherwise Playwright's Chromium, installed by
    `hector runner browser install`.
  - The tools appear to the agent as `browser_*`: navigate, snapshot, click, type, select, press, back, tabs and
    screenshot. They're the Playwright MCP tool set, renamed without the `mcp__` prefix.
  - Attaching to the everyday browser stays deferred (SPEC §12).
- **D39 · Browser trust:**
  - Every `browser_*` result **taints** the turn.
  - Read-only actions (navigate, snapshot, screenshot, tabs, back) are tier 1.
  - Interactions (click, type, select, press) are **tier 2**, because they act inside the dedicated profile, which is
    the allowed scope.
  - So on personal runners interactions ask unless the user bypasses approvals, and on sandbox runners they run freely.
  - Tier 3–4 tools (shell on personal runners, credentials, email and so on) in the same turn still hit the taint guard.
  - Admins can override per tool.
  - `browser_navigate` and `browser_tabs` accept only `http:`, `https:` and `about:blank` URLs, and refuse loopback,
    unspecified and the runner's own addresses, so a page or the agent can't reach another profile's debugging port
    or the runner's local services.
  - Each user's instance writes files only under its own output directory.
  - On a personal runner with `browser`, only the owner is offered `shell_run`: Playwright stores profiles without
    OS keychain encryption, so a shell would expose every member's cookies.
- **D40 · Live view** streams Chrome over CDP `Page.startScreencast`:
  - JPEG frames at quality 60, capped at 2 fps, at most 1280 px wide.
  - The runner opens its own CDP session to that profile's browser, using `--cdp-endpoint` or the remote-debugging
    port the runner picked when it launched the MCP server. The port binds to localhost only.
  - Frames go runner → broker (`browser.frame` chunks on a `browser.live` streaming RPC) → API → the user's WebSocket.
  - Input goes the other way, as `browser.input` RPCs: click x/y, scroll, key and text.
  - Only the profile's owner can watch it or take it over.
- **D41 · Takeover:**
  - A tool `browser_request_takeover { reason }` (tier 1) creates a blocker approval of kind `takeover` with the
    reason ("needs you: login", "2FA", "CAPTCHA"). It emits `approval-request` with `kind: 'takeover'`, and the turn
    waits, as D32 approvals do.
  - The app shows a "Take over" card that opens the live view. When the user presses **Done**, the approval resolves
    as `approved` and the agent continues. **Cancel** resolves as denied.
  - The system prompt tells the model to call `browser_request_takeover` whenever a page needs a login, 2FA or CAPTCHA.

## Data

- `approvals` gains `kind` (`tool` \| `takeover`, default `tool`) and `reason` text null.
- `runners.capabilities` may include `browser`. Runner config gains `browser: { enabled, executable?, headless? }`.

## Runner protocol additions

- `browser.live {userId}` is a streaming request. The runner replies with `chunk {stream:'frame', data: base64 jpeg, meta:{w,h}}` until it's cancelled.
- `browser.input {userId, event: {type:'click', x, y} | {type:'scroll', dx, dy} | {type:'key', key} | {type:'text', text}}` is answered with a result.
- The browser MCP tools travel over the existing `mcp.call` with `server: 'browser'` and `userId` in the request, so
  the runner routes the call to that user's instance.

## API

- `GET /api/v1/runners/:id/browser/live` (WebSocket, session auth, owner only):
  - the API opens `browser.live` through the broker, relays frames to the client, and forwards input frames from the
    client
  - the socket closes when the client leaves, and the RPC is cancelled
- Takeover approvals use the existing `POST /api/v1/approvals/:id`.

## UI (house style)

- **Live view:** a full-screen sheet on phone, or a large panel on desktop.
  - It holds the frame (with letterboxing), a mono status line (`live · mac-mini · 1280×800 · 2 fps`), the URL bar
    (read-only, mono) and **Done** / **Cancel** buttons.
  - Taps and clicks are mapped to page coordinates.
  - A keyboard input row on phone.
- **Chat:**
  - `browser_*` tool rows show the action and the URL (`→ browser_navigate example.com`) and a small thumbnail when the
    tool returned a screenshot.
  - A takeover card is a square panel with an accent rule: "Hector needs you · login on bank.example", with "Take over".
  - A "Watch" button in the chat header appears when the thread's runner has `browser` and a browser session is active.

## Tests

- CLI:
  - launch the MCP browser against a local test page, headless in CI
  - snapshot, click and type
  - per-user profile isolation: a cookie set as user A isn't visible as user B
  - the live frames stream
  - input changes the page
- Integration (real broker plus the in-process runner):
  - a chat turn using the browser tools on a local test page
  - a takeover approval round trip
  - live-view WebSocket owner-only access
- Kind: a sandbox runner with headless Chromium fetches a local test page and snapshots it.
