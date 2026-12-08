# 13 · Pursuits (M5)

Scope (SPEC §9, §11 M5): the interest model, starting Pursuits, sandboxed execution, deliverables, safeguards and the
Pursuits screen. Decisions D57–D62. **Simple first:** a Pursuit is a background agent run, like an M4 job, that gets
its own thread and its own sandbox runner, stops at hard limits, and ends by posting one deliverable to the inbox.

## Decisions

- **D57 · Interest model.** `interests.md` in the user's personal memory, a plain markdown list the agent maintains.
  - The heartbeat prompt (D43) also asks it to update `interests.md` from recent threads (topics the user keeps coming
    back to, things they said they're curious about) with `memory_write`, keeping it short.
  - 👍/👎 on a Pursuit deliverable appends `- More like: <title>` / `- Less like: <title>` to `interests.md`, the same way
    D47 writes `preferences.md`.
  - No separate scoring or embeddings.
- **D58 · Starting.** A tier-2 tool `pursuit_start { title, goal, why }`, offered only in heartbeat turns and inside
  Pursuits (for follow-ups). No approval and no pitch: it queues the Pursuit and says so in the turn.
  - `why` is the "Noticed X" line shown on the deliverable.
  - Follow-up Pursuits carry `parent_id` and `depth = parent.depth + 1`; depth ≤ 2.
  - Refused (tool error, nothing queued) when Pursuits are disabled for the user or paused by the admin, or when the
    user already has `maxQueued` (default 5) queued or running, or started `perDay` (default 3) today in their timezone.
  - The heartbeat prompt tells it to start a Pursuit only for something concretely useful to this user, grounded in
    `interests.md`, recent threads or household memory, and to prefer doing nothing.
- **D59 · Running.**
  - `pursuits` rows: `id`, `user_id`, `title`, `goal`, `why`, `status` (`queued` \| `running` \| `done` \| `failed` \|
    `stopped`), `parent_id`, `depth`, `thread_id`, `runner_id`, `model`, `steps`, `usage` (tokens in/out),
    `deliverable_item_id`, `stop_requested_at`, `created_at`, `started_at`, `finished_at`, `error`.
  - The M4 scheduler tick also claims queued Pursuits (`SKIP LOCKED`), at most `maxRunning` (default 1) per user.
  - A Pursuit started from a tainted turn is stored `created_tainted` and its run starts tainted (as jobs do, M4), so
    the D33 taint guard still applies to its tier 3–4 tools.
  - Each run gets a new thread titled after the Pursuit and, by default, a **new sandbox runner** bound to that thread
    (D37). If the user's setting `pursuitRunner` names one of their own personal runners, it runs there instead, and
    the D33 rules (approvals, taint guard) apply as on any personal runner.
  - It's a background turn (D24/D42) with the normal tool set for that runner — web, browser, memory, runner tools,
    installed integrations — plus `pursuit_start` (follow-ups) and `pursuit_attach`. Tier 3–4 actions go through the
    normal approval rules; an approval waits as an inbox blocker, and expiry counts as deny.
  - **Model:** the user's `pursuitModel` chain if set, else their default chain. The settings screen suggests putting a
    local model first.
  - **Memory:** the user's own personal memory and household memory, as in any of their turns. Never another member's
    personal memory (already true through RLS).
- **D60 · Safeguards.**
  - Hard limits per Pursuit: `maxSteps` (default 60 tool steps) and `maxMinutes` (default 30 wall-clock). The deadline is fixed per run at claim (`deadline_at`). Hitting one
    ends the turn, which then gets one final no-tools step to write up what it has.
  - **Stop:** the user's Stop button sets `stop_requested_at`; the running pod checks it every 5 s and aborts the turn.
    The deliverable still posts, saying it was stopped.
  - **Kill switch:** an admin instance setting `pursuitsPaused`. While set, nothing new starts or is claimed, and running
    Pursuits are stopped; queued ones stay queued and run after the pause is lifted. SPEC §10.4 "pause all agents" also pauses Pursuits.
  - **Usage log:** `steps`, `usage` and `model` per Pursuit; admins see every user's Pursuits with usage, users see
    their own.
- **D61 · Deliverable.**
  - When a Pursuit ends, it posts one inbox item `kind: 'pursuit'`, priority `normal`: title = the Pursuit title, body =
    "**Noticed** <why> → **did** <summary> → **here it is**" followed by the final text and the attached artifacts,
    with the thread link. 👍/👎 on it feeds D57.
  - `pursuit_attach { path, name? }` (tier 1) copies a file from the runner workspace into an attachment on the
    Pursuit's thread (the D25 attachments table, ≤ 10 MiB each, ≤ 10 per Pursuit).
- **D62 · Cleanup** (answers SPEC §12 "Cleaning up Pursuit artifacts"): the Pursuit's sandbox pod is removed when it
  ends; its workspace PVC is deleted 7 days after the Pursuit finishes. Attachments and the thread stay until the user
  deletes them.

## Settings

- User, under `users.settings.pursuits`: `enabled` (default `true`), `pursuitRunner` (`'sandbox'` or a runner id),
  `pursuitModel` (a chain, optional), `perDay` (default 3, max 10).
- Instance (admin): `pursuitsPaused`, `maxSteps`, `maxMinutes`.

## API (session)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/pursuits?status` | The user's Pursuits, newest first, with usage. |
| GET | `/api/v1/pursuits/:id` | One, with its children and deliverable. |
| POST | `/api/v1/pursuits/:id/stop` | |
| GET | `/api/v1/admin/pursuits` | Admin: everyone's, with usage. |
| PUT | `/api/v1/admin/settings` | Gains `pursuitsPaused`, `maxSteps`, `maxMinutes`. |
| GET, PUT | `/api/v1/me/settings` | Gains `pursuits`. |

## UI (house style)

- **Pursuits screen** (sidebar entry under Inbox; phone header button): sections Running, Queued, Done. Rows: title,
  mono status line (`running · 14 steps · 6 min · sandbox`), the "Noticed …" line; Running rows have a Stop button.
  Detail: goal, why, status, usage, follow-ups (children), deliverable and "Open thread →".
- **Settings › Pursuits:** enable switch, where they run (sandbox or one of your runners), model chain, per-day cap.
- **Admin › Pursuits:** pause switch, limits, and the usage log across users.
- Deliverable inbox items use the existing item screen, with artifacts listed as attachment rows.

## Tests

- Unit: limit checks (per-day in a time zone, queued cap, depth), the deliverable body.
- Integration: the heartbeat (mock provider) starts a Pursuit; the scheduler runs it on a fake sandbox runner against
  the mock provider and posts the deliverable with an attachment; per-user running/queued/per-day caps; depth cap;
  step and time limits end it with a write-up; Stop aborts it and still posts; admin pause stops and blocks; feedback
  appends to `interests.md`; a Pursuit can't read another member's personal memory; usage recorded.
- Kind smoke: a Pursuit queued through the API (scripted mock) runs in a sandbox pod and posts a deliverable.
