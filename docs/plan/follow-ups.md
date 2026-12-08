| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| fix-recall-lock | later | `routes/ws.itest.ts` "a message over 64 KiB closes with 1009" flaked once under suite load (error/close race in Bun WebSocket). |
| M3-03 review | M4 | approval WebSocket frames only reach sockets on the same API pod; other devices see the approval through push (M4) or a reload. |
| M3-05 review | M3 fixes | control-plane tools with no runner (remote MCP, web) go through `decide` as if on a sandbox, so a tier-3 remote MCP tool (e.g. send email) runs without asking. Treat "no runner" as personal for tier ≥ 3: ask unless the user has bypass on; the taint guard still applies. |
| M3-07 review | later | sandbox restart lock is per pod (two API pods can race and leave a stale token; the 60 s self-heal recovers it); sandbox netpol is IPv4 only; no ResourceQuota on the sandbox namespace. |
| M3-08 review | M3 fixes | export the protocol types `Runner` and `RunnerUpdateRequest`; the app derives them with `ReturnType<typeof X.parse>` for now. |
| I-04a review | I-02 | `inbox/schedule.ts` `validateSchedule` uses the wall clock; take `now` from `deps.clock`. |
| I-01 review | I-04 | `inbox/delivery.ts` has its own `NotificationSettings`; switch to the protocol type. |
| I-01 review | B-01 | takeover approvals must post blocker inbox items too (reuse `inbox/approvals.ts`). |
