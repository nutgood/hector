| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| M1-03 review | M1-07 | `routes/chat.ts`: when `runTurn` itself throws (e.g. a DB error), the `.catch` swallows it unlogged and the assistant row stays `streaming` forever; log it and mark the row `error`. |
| M1-06b review | M1 fixes | native chat doesn't stream (RN `fetch` has no `response.body`); use `fetch` from `expo/fetch` (part of `expo`, streams on iOS and Android) in `sendMessage` on native. Also: auto-scroll to the newest message. |
