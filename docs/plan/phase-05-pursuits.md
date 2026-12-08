# P5 · Pursuits (M5)

Design: `docs/design/13-pursuits.md`. Decisions D57–D62. No new dependencies. One review.

- **P5-01 · Data, settings and routes:** `pursuits` table with RLS, user and instance settings, the API table,
  the admin kill switch (also stops running Pursuits), usage fields.
- **P5-02 · Running:** scheduler claiming, per-Pursuit sandbox runner (or the chosen personal runner), the background
  turn with limits (steps, minutes, final write-up step), Stop, `pursuit_attach`, the deliverable item, PVC cleanup
  after 7 days. Deps: P5-01.
- **P5-03 · Starting and interests:** `pursuit_start` (heartbeat and follow-ups, caps, depth), heartbeat prompt changes
  for `interests.md`, feedback on deliverables into `interests.md`. Deps: P5-01.
- **P5-04 · UI:** Pursuits screen, Settings › Pursuits, Admin › Pursuits. 9/10 bar. Deps: P5-01.
- **P5-05 · Kind smoke:** a Pursuit runs in a sandbox pod and posts its deliverable. Deps: P5-02, P5-03.
- **M5 review.**
