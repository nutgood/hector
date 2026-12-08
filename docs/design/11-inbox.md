# 11 · Inbox, notifications and scheduling (M4)

Scope (SPEC §8, §11 M4): scheduler, cron jobs, watches, heartbeat, inbox, push (Expo and Web Push), digests,
quiet hours, feedback. Decisions D42–D47. **Simple first:** everything runs in the API pods. Jobs are claimed with
`SKIP LOCKED`, every job run is an ordinary agent turn in its own thread, and pushes carry no content.

## Decisions

- **D42 · Scheduler runs in every API pod.**
  - Every 15 s each pod claims up to 3 due jobs: `select … where enabled and next_run_at <= now order by next_run_at for update skip locked limit 3`.
  - Claiming sets `next_run_at` to the next fire time, computed with `croner` in the job's IANA timezone, and `running_since = now`.
  - The run itself happens outside the claim transaction.
  - A run is a background agent turn with the D24 style and the M2/M3 tool loop. It runs in a new thread titled after
    the job, with no SSE client attached.
  - A job whose `running_since` is older than 30 min is treated as crashed, and the sweep clears it.
  - There's no separate scheduler Deployment and no leader election. Cron catch-up runs at most once: missed fires
    collapse into one run.
- **D43 · Job kinds**, all of them owned by a user:
  - `cron`: `{ prompt, schedule (cron expr), timezone }`. The prompt runs as a turn.
  - `watch`: `{ url, condition, everyMinutes (≥ 15) }`. The job fetches the page with `fetchPage`, which goes through
    the SSRF guard, and hashes the extracted text. **Only when the text changed** does it run a short turn asking the
    model whether `condition` is now satisfied, with a yes/no answer and a one-line summary. A "yes" creates an inbox
    item and stores the hash. Watch turns run with no tools except `memory_search`.
  - `heartbeat`: one per user, created lazily.
    - It runs every `heartbeatHours` (a user setting: default 6, `0` disables it).
    - The turn reviews memory (always-loaded files plus recent changes), the last 24 h of threads (titles plus the last
      assistant message), and open inbox items.
    - It may create **0–3 inbox items** through the `inbox_post` tool. It's told to post nothing rather than noise.
- **D44 · Inbox:**
  - `inbox_items` rows: `user_id`, `kind` (`job` \| `watch` \| `heartbeat` \| `approval` \| `system`), `title`,
    `body` (markdown), `thread_id`, `job_id`, `approval_id`, `priority` (`blocker` \| `timely` \| `normal`),
    `created_at`, `read_at`, `archived_at`, `feedback` (`up` \| `down` \| null), `pushed_at`, `digest_id`.
  - Every job run posts one item with the turn's final text. A `silent` job posts only what its turn posts through
    `inbox_post`, so a quiet run posts nothing.
  - Pending approvals and takeovers appear in the inbox as `blocker` items, which resolve along with the approval.
- **D45 · Push:**
  - Two transports: **Expo push** for native, through Expo's HTTPS API with `expo-server-sdk` and an optional
    `HECTOR_EXPO_ACCESS_TOKEN`, and **Web Push** with VAPID through `web-push`, with VAPID keys generated once and kept
    in a chart Secret.
  - Pushes are **content-free**: the title is "Hector", the body is "Needs you" for blockers and "New in your inbox"
    for others, and the payload holds only `{ itemId }`. The app fetches the details after authenticating (SPEC §10.1).
  - Push targets live in `push_targets` (`device_id` → `kind`, `token` or `subscription`). A device's push target is
    deleted when the device is revoked, and also whenever a send gets a gone or unregistered response.
- **D46 · Delivery rules** (SPEC §8):
  - Each user has a pure function `decideDelivery(item, settings, state, now)` that returns `push-now`, `digest` or
    `hold`.
  - **Blockers** push right away, except during quiet hours, when they're held and pushed when quiet hours end. A
    blocker whose turn is waiting also stays visible in the app.
  - **Timely** items push right away if the daily unprompted budget isn't used up and it isn't quiet hours.
    Otherwise they go to the digest.
  - **Normal** items always go to the digest.
  - The budget counts unprompted pushes per local day: `pushBudget`, default 3.
  - User settings, under `users.settings.notifications`: `timezone` (IANA, defaulting to the browser's), `quietHours`
    (`{ start: '22:00', end: '07:00' } | null`), `digestTimes` (default `['08:00', '18:00']`), `pushBudget` and
    `heartbeatHours`.
- **D47 · Digests and feedback:**
  - At each digest time, if the user has undigested unread items, the system creates one `digest` inbox item. It's a
    deterministic markdown list built in code, not by a model, with links to each item, and it pushes "New in your inbox".
  - 👍/👎 on an item sets `feedback` and appends one line to the user's `preferences.md`, written as the agent with
    `via: 'agent'`: `- More like: <title>` or `- Less like: <title>`. The heartbeat prompt reads `preferences.md`, so
    the feedback steers it.

## Agent tools (tier 2 by default, so they run freely)

| Tool | Input | Notes |
|---|---|---|
| `schedule_create` | `{ title, prompt, schedule, timezone? }` | Creates a cron job and posts an inbox item: "I set up '<title>' (<human schedule>)". The item carries an Undo action (deletes the job). |
| `watch_create` | `{ title, url, condition, everyMinutes? }` | The same, for a watch. |
| `job_list` / `job_delete` | | Scoped to the user's own jobs. |
| `inbox_post` | `{ title, body, priority? }` | Only during heartbeat and job turns. Never `blocker`. |

## API (session)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/inbox?status=unread\|all&cursor` | Paginated, newest first. Blockers are pinned on top. |
| PATCH | `/api/v1/inbox/:id` | `{ read?, archived?, feedback? }` |
| POST | `/api/v1/inbox/read-all` | |
| GET, POST | `/api/v1/jobs` | Create a `cron` or `watch` job (heartbeats are managed by settings). |
| PATCH, DELETE | `/api/v1/jobs/:id` | `{ enabled?, title?, prompt?, schedule?, … }` |
| POST | `/api/v1/jobs/:id/run` | Run now. |
| GET, PUT | `/api/v1/me/settings` | Gains `notifications`. |
| POST, DELETE | `/api/v1/me/push-targets` | Register a push target for the current device: `{ kind:'expo', token }` or `{ kind:'webpush', subscription }`. |
| GET | `/api/v1/push/vapid-public-key` | |

## Client

- **Inbox screen.** It's the first sidebar entry, showing an unread count, and the phone's start tab.
  - It's an `Index` of items with a mono kind label, title, relative time and an unread marker (an accent square).
    Blockers come first.
  - Opening an item shows its markdown body and an "Open thread →" link, with 👍/👎 as square IconButtons labelled in
    mono (`more like this`, `less like this`) and Archive.
- **Jobs screen** (Settings › Jobs): an `Index` with a mono schedule (`0 7 * * 1-5 · America/Toronto`) and the next run.
  Each job can be enabled or disabled with a switch, run now or deleted. "New job" opens a Sheet with a prompt and
  schedule, which offers presets and shows a human-readable preview.
- **Settings › Notifications:** timezone, quiet hours, digest times, push budget, heartbeat interval, and "Enable
  notifications" (it asks for permission, then registers a push target).
- Native (iOS) uses `expo-notifications`. Web uses a small service worker (`apps/web/public/sw.js`) for Web Push, served by the static web
  handler with `Service-Worker-Allowed: /`. Tapping a notification opens `/inbox/<itemId>`.

## Tests

- Unit:
  - `decideDelivery`, as a table covering quiet hours that wrap midnight, the budget, priority and time zones including DST
  - next-fire computation in a time zone across DST
  - digest rendering
- Integration:
  - SKIP LOCKED claiming with two concurrent schedulers: each job runs exactly once
  - a cron job runs a turn against the mock provider and posts an item
  - a watch fires only when the content changes and the condition holds (local test page plus a scripted mock)
  - the heartbeat posts 0 items when the model says nothing
  - quiet-hours hold, then release
  - the digest groups items
  - feedback writes to `preferences.md`
  - pushes go through fake transports and contain no content
  - stale push targets are removed
- Kind smoke: a cron job with a one-minute schedule, created through the API, posts an inbox item within 90 s.
