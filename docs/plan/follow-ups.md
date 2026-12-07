| found in | fold into | finding |
|---|---|---|
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| M1-02 review | M1-03 | `streamChat` yields nothing when every model ends without text or no provider in the chain exists; emit a final `{type:'error', message:'No model produced a response'}` so the turn never ends silently. |
| M1-02 review | M1-03 | AI SDK 7.1.1 deprecates `image` parts; send images as `file` parts with their `image/*` media type. |
| M1-05 review | M1-06 | pin `react`/`react-dom` 19.3.0 and `react-native` 0.88.1 (the versions Expo SDK 58 bundles) so `expo install --check` is clean; native builds break on mismatched React Native. |
