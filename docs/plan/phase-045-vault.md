# P4.5 · Vault and self-extension (M4.5)

Design: `docs/design/12-vault.md`. Decisions D48–D56. No new dependencies expected (crypto, TLS and HTTP come from Bun
and the existing stack). One review (Claude, because it is isolation-heavy).

- **V-01 · Vault and secure card:** `secrets` table, encryption, redaction of tool results, `secrets_request` tool,
  approvals `kind: 'secret'` + `payload`, the answer endpoint, Secrets routes, audit.
- **V-02 · OAuth:** `oauth_states`, start/callback, token storage, refresh helper (used by V-03), a local fake provider
  for tests.
- **V-03 · Egress proxy:** `hector-server egress` (fetch-with-placeholders and CONNECT), egress tokens, host and
  secret checks, SSRF guard, redaction of responses, Helm Deployment/Service/NetworkPolicy, `last_used_at` and audit.
- **V-04 · Integrations:** manifest schema, storage and versions, catalog loading, agent tools (`integration_search`,
  `_write`, `_test`, `_install`, `_publish`), install approvals with the permission diff, integration pods (D55),
  installed tools exposed to the agent, rollback, household installs. Deps: V-01, V-03.
- **V-05 · Skills:** the `skills/` index in the system prompt. Small.
- **V-06 · Fastmail calendar:** the `integrations/fastmail-calendar` catalog entry (CalDAV list/create events), a fake
  CalDAV server for tests and kind, the kind smoke. Deps: V-04.
- **V-07 · UI:** secure card, install card, Settings › Secrets, Settings › Integrations with versions and diffs. 9/10
  bar. Deps: V-01, V-02, V-04.
- **M4.5 review.**
