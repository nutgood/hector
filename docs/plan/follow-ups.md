| found in | fold into | finding |
|---|---|---|
| P0-01 review | later | `parseCidr` rejects IPv4-mapped IPv6 CIDRs (`::ffff:0:0/96`) because they normalize to family 4; accept them by subtracting 96 from the prefix. |
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
| P0-05 review | P0-08 | `IpRateLimiter` keys IPv6 clients by full address, so one host rotating within its /64 gets a fresh bucket per address. Key IPv6 by its /64 prefix (helper in `http/client-ip.ts`). |
| P0-05 review | P0-08 | `main.ts`: `main().catch(() => process.exit(1))` drops the error; print it to stderr before exiting. |
| P0-05 review | later | `hono/bun` `getConnInfo` is deprecated in hono 4.13 in favour of the `@hono/bun` package; switch once approved. |
| P0-10b review | when adding a workspace | the `Dockerfile` copies each workspace `package.json` explicitly; every new package or app must be added there. |
| P0-14 dispatch | P0-07 | Postgres rate-limit keys (`auth:ip:`, `invite:ip:`, `recovery:ip:`, `authfail:<user>:<ip>`) must use `rateLimitKey(clientIp)` (IPv6 /64) instead of the raw IP; fix the refresh route from P0-06b too. |
