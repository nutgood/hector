# P4 · Inbox and scheduling (M4)

Design: `docs/design/11-inbox.md`. Decisions D42–D47. New approved deps: `croner` 11.1.0, `web-push` 4.0.0, `expo-server-sdk` 8.0.0 (api), and `expo-notifications` (mobile, the version Expo picks). One codex review.

- **I-01 · Data and inbox API:** `jobs`, `inbox_items` and `push_targets` with RLS; inbox routes; settings `notifications`; approvals mirrored into inbox blockers.
- **I-02 · Scheduler:** claiming, cron next-fire, job runs as background turns, the crash sweep, and the job routes and tools (`schedule_create`, `watch_create`, `job_list`, `job_delete`, `inbox_post`).
- **I-03 · Watches and heartbeat.**
- **I-04 · Delivery:** `decideDelivery`, the push transports, VAPID keys in the chart, digests, feedback into `preferences.md`.
- **I-05 · UI:** Inbox, Jobs and Notifications settings; push registration (native and the web service worker). Same 9/10 bar.
- **M4 review.**
