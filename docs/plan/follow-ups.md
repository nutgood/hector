| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| fix-recall-lock | later | `routes/ws.itest.ts` "a message over 64 KiB closes with 1009" flaked once under suite load (error/close race in Bun WebSocket). |
| M3-01 review | M3-07 | sandbox runner pods need `enableServiceLinks: false`. Service env injection (`HECTOR_BROKER_PORT=tcp://…`) crash-looped the api and broker pods. |
| M3-03 review | M4 | approval WebSocket frames only reach sockets on the same API pod; other devices see the approval through push (M4) or a reload. |
| M3-03 review | M3 fixes | a pod crash mid-approval leaves the row `pending`. Extend the interrupted-turn sweep to mark `pending` approvals older than 15 min as `expired`. |
