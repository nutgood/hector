# 05 · Build, deploy, CI (M0)

## Server binary and image

- `hector-server` = `bun build --compile --minify --sourcemap services/api/src/main.ts`.
  Subcommands: `serve`, `migrate`, `admin invite --name <n> [--email <e>] [--role admin|member] [--ttl-hours 1..24]`.
  `admin invite` prints exactly one line, the invite URL, on stdout.
- `Dockerfile` at repo root, multi-stage: `oven/bun:<pinned>` builds (`bun install --frozen-lockfile`,
  compile for the target arch); runtime `gcr.io/distroless/cc-debian12:nonroot` pinned by digest, with
  `/app/hector-server` and `/app/migrations`. `USER 65532`, `ENTRYPOINT ["/app/hector-server"]`,
  `CMD ["serve"]`, `ENV HECTOR_MIGRATIONS_DIR=/app/migrations`. No shell in the image.

## Helm chart `deploy/helm/hector`

Values (top level): `image {repository, tag, digest, pullPolicy}`, `publicUrl` (required),
`replicaCount` (2), `resources`, `trustedProxies` (list of CIDRs), `logLevel`,
`ingress {enabled, className, annotations, tls {secretName, clusterIssuer}}`,
`gateway {enabled, parentRefs}` (HTTPRoute instead of Ingress),
`postgres {mode: cnpg|external, cnpg {instances, storageSize, storageClass, imageName}, external {existingSecret}}`,
`networkPolicy {enabled, ingressNamespaceSelector}`, `podSecurityContext`, `securityContext`.

Templates:
- `deployment.yaml`: the api with an initContainer `migrate` (same image, args `["migrate"]`, gets only
  `HECTOR_DATABASE_URL_MIGRATE`). The main container gets the app and auth URLs and not the migrate URL.
  Probes: liveness `/healthz`, readiness `/readyz`. `readOnlyRootFilesystem`, `runAsNonRoot`, all
  capabilities dropped, `seccompProfile: RuntimeDefault`, `automountServiceAccountToken: false`.
  `terminationGracePeriodSeconds: 30`.
- `service.yaml` (ClusterIP 80 → 8080), `ingress.yaml` / `httproute.yaml`, `pdb.yaml` (minAvailable 1).
- `cnpg-cluster.yaml` (mode cnpg): `Cluster` named `<release>-db`, `bootstrap.initdb {database: hector, owner: hector_owner}`,
  `managed.roles` for `hector_app` and `hector_auth` (login, no bypassrls, `passwordSecret`).
- `secrets.yaml` (mode cnpg): `kubernetes.io/basic-auth` secrets for the two roles. Passwords are 32
  alphanumeric characters, reused from the existing secret via `lookup` so upgrades don't rotate them.
- Connection URLs are assembled with Kubernetes env expansion, e.g.
  `postgres://hector_app:$(HECTOR_DB_APP_PASSWORD)@<release>-db-rw:5432/hector?sslmode=require`.
  In external mode, `existingSecret` holds the keys `appUrl`, `authUrl` and `migrateUrl`.
- `networkpolicy.yaml`: api ingress only from `ingressNamespaceSelector` on 8080. In cnpg mode, the db
  pods accept 5432 only from the api pods and from the CNPG operator namespace; port 8000 and
  instance-to-instance traffic are allowed for the operator and replication.

## Local cluster (kind)

`deploy/kind/cluster.yaml`: one node with host ports 8080→80 and 8443→443.
`deploy/kind/values.yaml`: `publicUrl: https://hector.localtest.me:8443`, ingress class `traefik`,
`clusterIssuer: hector-selfsigned`, cnpg with 1 instance, `replicaCount: 2`.

mise tasks:
- `kind:up`: create the cluster `hector` if it's missing. Install pinned versions of cert-manager
  (with a self-signed ClusterIssuer `hector-selfsigned`), the CNPG operator and Traefik (helm, NodePort
  mapped to the host ports). Build the image, `kind load` it, then `helm upgrade --install --wait`.
- `kind:smoke`: `bun scripts/smoke.ts`, which runs `kubectl exec deploy/hector -- /app/hector-server admin invite --role admin --name Smoke`,
  then, through `https://hector.localtest.me:8443` (TLS verification off for the self-signed cert only), redeems
  the invite with `SoftAuthenticator`. It then checks `/api/v1/me`, refreshes, logs in again, opens the WebSocket and
  expects `hello`, and checks that refresh-token reuse revokes the device. Exits non-zero on any failure.
- `kind:down`: delete the cluster.

## CI (GitHub Actions, `.github/workflows/ci.yml`)

Every action is pinned by commit SHA. `permissions: contents: read` by default.
Jobs:
1. `check`: mise install, `bun install --frozen-lockfile`, `mise run check` (biome, typecheck, unit tests), actionlint.
2. `integration`: a `pgvector/pgvector:pg17` service container, then `mise run test:integration`.
3. `helm`: `helm lint`, `helm template` for both postgres modes, piped to `kubeconform -strict` with CRD schemas skipped.
4. `kind`: `mise run kind:up && mise run kind:smoke`.
5. `image` (push to `main` and `v*` tags only; needs 1–4): build multi-arch, push to `ghcr.io/<repo>/hector-server`,
   and sign keylessly with cosign (`id-token: write`, `packages: write` on this job only).
   On `main` it also pushes the chart to `oci://ghcr.io/<repo>/charts/hector` as `<chart version>-main.<run number>`
   with `appVersion: sha-<commit>`, so a deployment that follows the newest prerelease always gets a chart and
   images from the same green commit (`mise run helm:publish`).

## Egress proxy (M4.5)

- `hector-server egress` runs as its own Deployment and Service (same image, `args: [egress]`, port `HECTOR_EGRESS_PORT`, default 8090). It needs the auth DB URL and `HECTOR_SECRET_KEY`.
- Its NetworkPolicy admits only integration pods (`hector.io/role: integration`) and lets it reach port 443 outside the blocked CIDRs, DNS and Postgres. The API gets `HECTOR_EGRESS_URL` to hand to integration pods. See `12-vault.md` D51.
