| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| M2 wiring review | M2 fixes | `chat/recall.ts` takes a global `pg_advisory_xact_lock(hashtext('hector-memory-recall'))`, which serializes every user's recall (probably guarding the lazy creation of standard files). Lock per user/scope instead, or make `getFile`'s lazy insert `on conflict do nothing` and drop the lock. |
