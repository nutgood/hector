| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| M2-03a review | M2-03b | `streamChat` ignores `tool-error` parts (invalid tool input): the step ends with no output. Feed a synthetic error tool result back to the model so it can correct itself. Also: per-step `finish` events reach `onEvent`; the API must not treat one as the end of the turn. |
| M2-01 review | M2-02 | existing databases (the persistent kind cluster, any earlier install) never ran CNPG `postInitApplicationSQL`, and pgvector isn't trusted, so migration `0005_vector` fails as `hector_owner`. Make `deploy/kind/deploy.sh` create the extension as `postgres` on the existing DB pod before `helm upgrade`, and note this upgrade step in the chart NOTES. |
