| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| fix-recall-lock | later | `routes/ws.itest.ts` "a message over 64 KiB closes with 1009" flaked once under suite load (error/close race in Bun WebSocket). |
| M3-03 review | M4 | approval WebSocket frames only reach sockets on the same API pod; other devices see the approval through push (M4) or a reload. |
| M3-07 review | later | sandbox restart lock is per pod (two API pods can race and leave a stale token; the 60 s self-heal recovers it); sandbox netpol is IPv4 only; no ResourceQuota on the sandbox namespace. |
| I-04a review | I-02 | `inbox/schedule.ts` `validateSchedule` uses the wall clock; take `now` from `deps.clock`. |
| I-01 review | B-01 | takeover approvals must post blocker inbox items too (reuse `inbox/approvals.ts`). |
| M3 fix | later | revoking a runner doesn't drop its socket until the broker's next rpc or 60 s last-seen check; the revoke route could tell the broker to disconnect. `GET /v1/models` through a runner only lists the first matching server's models. |
| I-02 review | later | stopping the scheduler only clears the timer; a run cut off by pod exit is recovered by the 30-min sweep without a failure item. `splitModelId`/`chainFromSettings` live in `routes/models` but are used by `chat/engine.ts` and `inbox/job-run.ts`. |
| B-01 review | release | the compiled `hector` binary doesn't bundle `@playwright/mcp`; ship it next to the binary (run with `BUN_BE_BUN=1`). No `hector runner browser enable` yet: users set `browser.enabled` in `runner.json`. |
| I-04 review | later | Expo push receipts aren't polled, so `DeviceNotRegistered` reported only in a receipt never prunes the target. The delivery pass checks every active user each 15 s tick; throttle if the user count grows. |
| B-02 review | later | live view only re-resolves the page when the watched target closes (switching tabs keeps the old one); no max duration for a live session; no modifier key combos. |
| B-04 review | release | `hector runner browser install` from a compiled binary needs `BUN_BE_BUN=1` on the child; the sandbox image's `playwright-mcp` stage installs without a lockfile (exact pins only); sandbox image is +508 MB (arm64, amd64 unmeasured); no CJK/emoji fonts in sandbox screenshots. |
| I-05 review | later | native push needs an EAS `projectId` in app config; add `GET /inbox/:id` (detail currently fetches via `PATCH {read:true}`); inbox items should carry the approval kind instead of the app inferring takeovers from the title. |
| I-05 polish | UI pass | memory "Create" sheet and chat rename/delete sheets still put the primary first and Cancel second; move primary to the trailing edge. |
| B-03 review | later | screenshots sent to a text-only model fail the turn (needs a per-model vision flag); assistant parts persist only at turn end, so reloading during a pending takeover hides the tool rows above it; native bearer-header live WebSocket unverified on iOS. |
| B-03 polish | later | phone live view: no pinch or double-tap zoom; at 1:1 you switch to fit to scroll the page; on phone web a pan stops when the finger leaves the frame. |
| M3.5 fix | later | browser URL guard checks only the requested URL (a public page redirecting to loopback gets through); `browser_tabs new` accepts an unguarded `isolatedContext`; the 2-live-view cap is per pod; the app shows a generic error for close code 4429; Linux personal runners run Playwright Chromium with `--no-sandbox`. |
| M4 fix | later | a digest's own push isn't un-marked when every send fails. |
| V-01 review | later | streamed tool-output redaction is per chunk (a value split across chunks gets through; the final result is redacted); encoded forms (URL/base64/JSON-escaped) and images aren't redacted. |
| V-02 review | later | OAuth token requests resolve DNS separately from `fetch` (rebinding window, like web fetch); a secret marked `needs_reconnect` posts no inbox item. |
| V-07a review | later | Rotate sheet can't rotate `fields`/`oauth` values (field names not stored); native OAuth Connect unverified on a device. |
| V-04 review | later | copied catalog entries don't pick up newer catalog versions; installed tools have no input schema until their pod has run once (add manifest `inputSchema`); deleting a published integration cleans members' pods only on the next reaper sweep. `fields` secrets don't keep field names. |
| V-06 review | M4.5 fixes | kind smoke step 16 (sandbox headless browser) broken since the M3.5 URL guard blocks its `127.0.0.1` page; needs a test-only browser trusted-origin setting for sandbox runners (Helm value off by default). Non-secret `fields` (e.g. usernames) are still redacted from tool results. |
| V-06 review | later | the Fastmail app-password link is unverified; the `hector-egress.ts`/`hector-mcp.ts` helper copies in catalog entries are kept in sync by hand; pre-migration egress tokens aren't revocable by integration id (expire within 24 h). |
| P5-01 review | P5-02 | `inbox_items_kind_check` lacks `pursuit`; the scheduler must not claim while `pursuitsPaused`. |
| P5-03 review | P5-02 | reconcile `queuePursuit` (P5-03's `pursuits/queue.ts`); set `pursuitId`/`itemKind: 'pursuit'` on Pursuit turns; per-day counts `created_at` (a Pursuit stopped while queued still uses the day's budget); count+insert has no lock. |
