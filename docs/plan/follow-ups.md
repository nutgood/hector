| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | P0-08 | `main.ts`: `main().catch(() => process.exit(1))` drops the error; print it to stderr before exiting. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| P0-14 dispatch | P0-07 | Postgres rate-limit keys (`auth:ip:`, `invite:ip:`, `recovery:ip:`, `authfail:<user>:<ip>`) must use `rateLimitKey(clientIp)` (IPv6 /64) instead of the raw IP; fix the refresh route from P0-06b too. |
| P0-06b review | P0-07 | `auth/sessions.ts` computes cookie `Max-Age` from `Date.now()`; take `now: Date` (from `deps.clock`) in `setSessionCookies` and update callers and tests. |
