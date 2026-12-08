# 16 · Providers: defaults, probing, discovery, config (M8)

Found deploying to a real cluster: a fresh install with one provider can't chat until each user builds a model
chain by hand (the turn fails with `No model configured`). Admins also had to type model ids blind, with no way
to test a provider, and couldn't declare providers from Kubernetes.

## D60 · Chain resolution falls back to instance defaults

`resolveChain(threadModel, userChain, instanceDefault, providers)` in `services/api/src/chat/chain.ts`, used by
chat turns, jobs and Pursuits (Pursuits keep `pursuitModel` first). The first non-empty source wins, then the
result is filtered with `usableChain` as today:

1. `threads.model` followed by the user chain (as `buildChain` does now)
2. `instance_settings.defaultModelChain`: `string[]` of `providerId/modelId`, at most 5, set by admins
3. implicit: every model of every enabled provider with `runner_id is null`, providers by `created_at`, models
   in stored order, capped at 5

The fallback applies only when step 1 is empty *after* filtering, so a user whose chain points only at a deleted
provider still gets an answer. `GET /api/v1/admin/settings` and `PATCH` gain `defaultModelChain` (validated like
the user chain: enabled providers and models only). `GET /api/v1/me/model-chain` is unchanged (the user's own chain);
`GET /api/v1/models` gains `defaultChain: string[]` (the resolved steps 2–3) so clients can show "Default: …" when
the user chain is empty.

## D61 · Probing and model discovery

`services/api/src/providers/discover.ts`:
`listModels(config: { kind, baseUrl, apiKey }, fetch): Promise<ProbeResult>`.

| kind | request |
|---|---|
| `openai_compatible` | `GET {baseUrl}/models`, `Authorization: Bearer <key>` when a key is set |
| `openai` | `GET https://api.openai.com/v1/models`, bearer |
| `anthropic` | `GET https://api.anthropic.com/v1/models?limit=1000`, `x-api-key`, `anthropic-version: 2023-06-01` |

The response must be `{ data: [{ id: string }] }`. Ids that fail `ProviderModel` are dropped; the list is sorted and
de-duplicated, then capped at 500. The timeout is 10 s. A runner-scoped provider uses `runnerFetch(deps, runnerId)`.

`ProbeResult` = `{ ok: true, models: string[], latencyMs }` or
`{ ok: false, error: 'unreachable' | 'timeout' | 'unauthorized' | 'bad_response', status?: number }`
(`unauthorized` = 401/403; any other non-2xx = `bad_response` with `status`). Raw provider bodies and messages go
only to the server log.

`POST /api/v1/admin/providers/probe` (admin) with body `{ providerId?, kind?, baseUrl?, apiKey?, model? }`
returns `200 { models: ProbeResult, chat?: { ok: true, latencyMs } | { ok: false, error } }`. With `providerId`, the
stored provider fills in any field that's absent (that's how an edit form tests without re-entering the key). Without
it, `kind` is required and `baseUrl` follows the usual kind rule. When `model` is given, the endpoint also runs one
non-streaming completion (`max output tokens 1`, prompt `ping`) through the same provider factory the chat engine uses;
`chat.error` uses the same codes. Probe is rate-limited to 30 per admin per minute.

Base URLs may be private (an in-cluster or tailnet endpoint is the point). Probe is admin-only, like provider writes.

### Auto models

`providers.models_auto boolean not null default false`. When it's true, `models` is owned by discovery:
- create/PATCH with `modelsAuto: true` may send `models: []` (otherwise `models` still needs at least 1). The server
  probes immediately; on failure it stores `[]` and the provider contributes no models until a refresh succeeds.
- `refreshAutoModels(deps)` re-probes every enabled auto provider on start and every hour (single replica via
  `pg_try_advisory_lock`). A failed probe keeps the last good list. When the list changes, an audit event
  `provider.models_refreshed { providerId, added, removed }` is written.
- `POST /api/v1/admin/providers/:id/refresh` (admin) runs it for one provider and returns the `Provider`.

## D62 · Providers declared in config

`HECTOR_PROVIDERS_FILE` (optional) names a JSON file:

```json
{
  "providers": [
    { "name": "omlx", "kind": "openai_compatible", "baseUrl": "http://omlx.hector.svc:8000/v1",
      "apiKey": "…", "models": "auto", "enabled": true }
  ],
  "defaultChain": ["omlx/Qwen3.8-Flash-Next-oQ4e-mtp"]
}
```

`models` is `"auto"` or a non-empty list. `enabled` defaults to true. `defaultChain` entries are `providerName/modelId`.
The schema is the zod `ProvidersFile` in `@hector/protocol`; an invalid file fails startup with a message that names the
bad path (never the key).

Sync (`services/api/src/providers/config-sync.ts`, auth pool) runs at `serve` start and whenever the file's content
hash changes (checked every 30 s; Kubernetes rewrites mounted Secrets in place), inside
`pg_advisory_xact_lock(hashtext('hector.providers.config'))`:
- `providers.source text not null default 'ui' check (source in ('ui','config'))`.
- Each entry is upserted by `name`. An existing `ui` provider with that name is adopted (id kept, so chains survive)
  and becomes `config`. The key is sealed with `seal()` like the route does.
- `config` providers missing from the file are deleted.
- When `defaultChain` is present, it's resolved to ids and written to `instance_settings.defaultModelChain`;
  unknown names or models fail the sync (logged, previous state kept). When it's absent, the setting is left alone.
- Audit `provider.config_synced { created, updated, deleted }` only when something changed.
- Auto-model entries are probed after the transaction commits (no network inside the lock).

The API returns `source` on `Provider`. PATCH and DELETE on a `config` provider return
`409 { code: 'provider_managed' }`; `POST /:id/refresh` is allowed.

Helm: `providers.existingSecret` (key `providers.json`) is mounted read-only at `/etc/hector/providers/` on the api
pods, and `HECTOR_PROVIDERS_FILE=/etc/hector/providers/providers.json` is set. When the value is empty, nothing is mounted.

## UI (web settings → Models)

- The provider form has **Test**, which probes and shows latency or the error code, and runs a test chat against
  the first selected model. **Detect models** fills a searchable checklist from the probe; you can still add an id by
  hand. A **Keep in sync** toggle sets `modelsAuto`; the checklist becomes read-only.
- Each provider row has a **Test** action and, for auto providers, **Refresh models**.
- `config` providers show a "Managed by config" badge, with no edit or delete.
- Admins get a **Default chain** editor (the same `ModelChainEditor`) in instance settings. A user whose chain is
  empty sees "Using the default: …" in their own chain editor.
