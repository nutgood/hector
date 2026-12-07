| found in | fold into | finding |
|---|---|---|
| P0-01 review | later | `parseCidr` rejects IPv4-mapped IPv6 CIDRs (`::ffff:0:0/96`) because they normalize to family 4; accept them by subtracting 96 from the prefix. |
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | P0-08 | `IpRateLimiter` keys IPv6 clients by full address, so one host rotating within its /64 gets a fresh bucket per address. Key IPv6 by its /64 prefix (helper in `http/client-ip.ts`). |
| P0-05 review | P0-08 | `main.ts`: `main().catch(() => process.exit(1))` drops the error; print it to stderr before exiting. |
| P0-05 review | P0-10b | the compiled binary can't find migrations without `HECTOR_MIGRATIONS_DIR`; the image must set `HECTOR_MIGRATIONS_DIR=/app/migrations` and copy `packages/db/migrations` there. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
