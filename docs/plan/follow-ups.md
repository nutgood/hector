| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | P0-08 | `main.ts`: `main().catch(() => process.exit(1))` drops the error; print it to stderr before exiting. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| P0-07 review | P0-08b | `completeLogin` sets `sign_count = newCounter` unconditionally; make it `greatest(sign_count, newCounter)` (or `where sign_count < newCounter` and treat 0 rows as a regression) so two concurrent logins can't move the counter backwards. |
| P0-07 merge | P0-08b | `openapi/document.test.ts` hardcodes the committed path list, which conflicts on every route merge; derive the expected set from `routeSpecs` instead. |
