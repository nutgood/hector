# M8 · Providers

Design: [16-providers.md](../design/16-providers.md). Exit: a fresh install with one provider chats without any
chain set; an admin can test a provider, detect its models and keep them in sync; providers and the default chain
can be declared in a mounted Secret; the kind smoke covers a config-declared provider with auto models.

```
PR-01 default chain ───────────────┐
PR-02 probe + discovery ──► PR-03 config sync + helm ──► PR-04 web UI
```

### PR-01 · Default chain fallback
- **Deps:** none
- **Read:** 16-providers D60; 06-chat (chain); `services/api/src/routes/chat.ts`, `routes/models.ts`, `routes/settings.ts`, `settings/instance.ts`, `inbox/job-run.ts`, `pursuits/run.ts`; `packages/protocol/src/chat.ts`
- **Do:** `chat/chain.ts` with `resolveChain` and the implicit default; use it in chat, jobs and Pursuits. `defaultModelChain` on admin settings GET/PATCH (validated like the user chain). `defaultChain` on `GET /api/v1/models`. Run `mise run gen`.
- **Files:** `services/api/src/chat/chain.ts` (+ test), the routes above, protocol schemas, generated openapi
- **Accept:** unit tests: thread → user → instance → implicit order; a user chain that filters to empty falls back; runner providers are excluded from the implicit set; cap 5. Itest: a new user with no chain gets a streamed answer from the only provider (mock); an admin PATCH with an unknown model returns 400.

### PR-02 · Probe, discovery and auto models
- **Deps:** none
- **Read:** 16-providers D61; `services/api/src/routes/providers.ts`, `chat/providers.ts`, `chat/engine.ts` (provider factory, `runnerFetch`), `auth/rate-limit.ts`, `main.ts` (sweeps); `scripts/mock-provider.ts`
- **Do:** `providers/discover.ts` (`listModels`, `probeChat`), migration adding `providers.models_auto` and `providers.source` (the column ships here and stays `'ui'` until PR-03), the probe and refresh routes, `modelsAuto` on create/PATCH, the hourly `refreshAutoModels` sweep, and `source` + `modelsAuto` on `Provider`. Add `GET /v1/models` to the mock provider if it's missing. Run `mise run gen`.
- **Files:** `services/api/src/providers/discover.ts` (+ test), `providers/refresh.ts`, `routes/providers.ts`, `main.ts`, `packages/db` schema + migration, protocol, `scripts/mock-provider.ts`, generated openapi
- **Accept:** table-driven unit tests for each kind against a fake fetch: success, 401 → `unauthorized`, 500 → `bad_response` + status, a malformed body, a timeout, id filtering, sort and dedupe. Itests: probe with `providerId` uses the stored key; a member gets 403; create with `modelsAuto` and `models: []` stores the discovered list; the refresh keeps the last good list on failure and audits only on change.

### PR-03 · Providers from config + helm
- **Deps:** PR-01, PR-02
- **Read:** 16-providers D62; `@hector/core` `loadConfig`; `routes/providers.ts`; `settings/instance.ts`; `deploy/helm/hector` (deployment, values, schema); `deploy/kind/*`; `scripts/smoke.ts` (mock provider step)
- **Do:** `ProvidersFile` schema, `HECTOR_PROVIDERS_FILE` in config, `providers/config-sync.ts` (startup + 30 s hash watch, advisory lock, adopt/upsert/delete, default chain, audit, post-commit auto probe), 409 `provider_managed` on PATCH/DELETE. Helm `providers.existingSecret` mount + env + schema. kind values: a `hector-providers` Secret that declares the mock provider with `models: "auto"` and a `defaultChain`. Smoke: one step asserts the provider is `source: config` with discovered models and that a fresh user with no chain chats through it. Add `services/api/src/providers/config-sync.ts` to the auth-pool allow list in `AGENTS.md`.
- **Files:** `packages/protocol` (ProvidersFile), `packages/core` config, `services/api/src/providers/config-sync.ts` (+ itest), `main.ts`, `routes/providers.ts`, helm templates/values/schema, `deploy/kind/values.yaml` + up script, `scripts/smoke.ts`, `AGENTS.md`
- **Accept:** itests: first sync creates; re-sync with the same file is a no-op (no audit); a renamed entry deletes the old one; adopting a `ui` provider keeps its id; an unknown `defaultChain` entry leaves the previous state; PATCH on a config provider returns 409. `helm template` with and without `providers.existingSecret` passes kubeconform. `mise run kind:up && mise run kind:smoke` is green.

### PR-04 · Web UI
- **Deps:** PR-03
- **Read:** 16-providers § UI; 15-t3-shell (look and feel); `apps/web/src/components/settings/ModelsSettings.tsx`, `ModelChainEditor.tsx`, `AdminInstanceSettings.tsx`, `controls.tsx`; `packages/client/src/settings-api.ts`
- **Do:** Test / Detect models / Keep in sync on the provider form; Test and Refresh row actions; "Managed by config" badge with no edit or delete; the admin Default chain editor; "Using the default: …" when the user chain is empty. Client API functions with tests.
- **Files:** the components above, `packages/client/src/settings-api.ts` (+ test)
- **Accept:** client unit tests for the new calls; web typecheck; screenshots per `ui-screenshots.md` of the form after Detect, a failed Test, a managed row, and the default-chain hint.
