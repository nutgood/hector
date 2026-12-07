| found in | fold into | finding |
|---|---|---|
| P0-02 review | P0-06 | add index `session_tokens_user_id_idx` (bulk revocation per user, signout-all); regenerate the migration with `mise run db:generate`. |
| P0-01 review | later | `parseCidr` rejects IPv4-mapped IPv6 CIDRs (`::ffff:0:0/96`) because they normalize to family 4; accept them by subtracting 96 from the prefix. |
| P0-10a review | P0-11 | pin kubeconform schemas for CNPG `Cluster` and Gateway `HTTPRoute` (the datreeio CRDs-catalog) instead of `-ignore-missing-schemas`. |
