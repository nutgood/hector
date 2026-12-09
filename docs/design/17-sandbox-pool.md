# 17 · Fast sandboxes: gVisor, warm pool, fast cold start (M9)

Measured on the first real cluster (3 nodes, Ceph RBD, image already on the node), binding a thread to a new sandbox
took 12 s until the runner was online:

| step | time |
|---|---|
| PVC provisioned, pod scheduled, volume attached | ~1 s |
| first mount: RBD map + `mkfs.ext4` of the fresh 5 Gi image | ~9 s |
| container start | ~1 s |
| API notices the runner (polls the broker every 1 s) | 1–2 s |

Targets: a **warm** bind (pool not empty) has the runner usable in **< 500 ms** p95; a **cold** bind (pool empty, image
cached) in **< 3 s** p95; reopening a thread whose pod was reaped (its volume exists) in **< 3 s**.

## D63 · Runtime class

`sandbox.runtimeClassName` (Helm, default empty) → `HECTOR_SANDBOX_RUNTIME_CLASS` → `spec.runtimeClassName` on every
pod the API creates in the sandbox namespace (thread sandboxes, pool pods, integration pods, Pursuit sandboxes). Clusters
that have gVisor set it to `gvisor` (the RuntimeClass and runsc live in the cluster's own config, not in the chart).

## D64 · Seeing the runner come online

The broker gains `GET /internal/runners/:id/online?waitMs=N` (internal token, same as the other internal routes): it
answers `200 {online: true}` as soon as that runner's hello completes, or `{online: false}` after `waitMs` (≤ 30 000).
`ensureRunning` uses it instead of polling `/internal/runners/online`. The broker resolves waiters from the same place it
logs `runner online`.

## D65 · Image pre-pull

`sandbox.prePull.enabled` (default true) adds a DaemonSet in the sandbox namespace: an init container with the sandbox
image and `command: ["/bin/true"]`, then `registry.k8s.io/pause:3.10` pinned by digest. Restricted pod security, tiny
requests, no runtime class (it runs no untrusted code). Every node then has the image before any sandbox lands there,
and a new chart rolls the DaemonSet, which pulls the new image. The sandbox NetworkPolicy must not select it
(label it `hector.io/role: prepull` and give it a deny-all policy).

## D66 · Volume pool

Formatting is the cold-start cost, so volumes are formatted ahead of time.

- `runners.workspace_claim text null`: the PVC name a sandbox runner mounts. Today's sandboxes keep
  `sandbox-<runnerId>` (null means that name, so existing rows keep working).
- Pool volumes are PVCs named `pool-<uuid>` labelled `hector.io/pool=volume`. A pool volume is made by creating the PVC,
  then a one-shot **formatter** pod (sandbox image, runtime class, restricted, `args: ["runner", "format-workspace"]`
  which writes a marker file and exits) that mounts it so the CSI driver formats it. When the pod succeeds it's deleted and
  the PVC is labelled `hector.io/pool-state=ready`.
- Claiming a volume: list `ready` pool PVCs, then claim one by patching its labels with `resourceVersion` set
  (optimistic concurrency; a 409 means another replica won, try the next). The claimed PVC gets the sandbox labels
  (`hector.io/runner-id`) and its name goes into `runners.workspace_claim`. When none are ready, fall back to today's path
  (create `sandbox-<runnerId>` and pay the format cost).
- `sandbox.pool.volumes` (default 3) ready volumes are kept.

## D67 · Warm pod pool

- Pool runners are `runners` rows with `kind = 'sandbox'`, **`owner_id` null**, `thread_id` null and
  `pooled_at` set. `owner_id` becomes nullable with `check (owner_id is not null or pooled_at is not null)`. RLS policies
  compare `owner_id = hector_uid()`, so pool rows are invisible to users. Nothing routes a tool call to a runner that has
  no thread, so an unclaimed pool runner is inert.
- A pool pod is an ordinary sandbox pod (same spec, runtime class, a pool volume from D66) with label
  `hector.io/pool=pod`, its runner config already minted, connected to the broker and idle.
- **Claim** (in `bind`): one transaction
  `update runners set owner_id = $owner, thread_id = $thread, pooled_at = null where id = (select id from runners where
  pooled_at is not null and <online per broker> order by pooled_at limit 1 for update skip locked) returning id`. The
  online check happens before the transaction (ask the broker for online ids, pass them as `id = any($ids)`). Labels on the
  pod and PVC are patched afterwards (best effort; the DB row is the truth). If nothing is claimable, fall back to the
  cold path. A claimed pod is never returned to the pool; pods are single-use, so there's no cross-user residue.
- **Refill**: a loop in the API (one replica, `pg_try_advisory_lock('hector.sandbox.pool')`) keeps
  `sandbox.pool.pods` (default 2, 0 disables) pool pods: it starts the missing ones right after a claim (`notify`
  in-process plus a 10 s tick), and it replaces pool pods whose image differs from the configured image or that are
  older than 24 h. The reaper skips `hector.io/pool=pod` pods.
- Pool pods count toward the per-cluster sandbox capacity; a full cluster just means an empty pool.
- The runner process doesn't know its owner; the API and broker enforce ownership per call, as today.

## D68 · Measuring it

`bind` + `ensureRunning` log `sandbox ready` with `{runnerId, path: 'warm'|'cold'|'resume', ms}`. The kind smoke
asserts a warm bind is online in < 500 ms and a cold one (pool size 0 for that step) in < 10 s (kind is slower than
real nodes; the 3 s target is checked on the real cluster, see `docs/plan/phase-09-sandbox-pool.md`).

## Measured after SB-02 (mcnug, gVisor, Ceph RBD, 2026-12-09)

A cold bind on an idle cluster with a pre-formatted pool volume: **4.8 s** PATCH → runner online.

| step | time |
|---|---|
| PVC already bound; RBD attach (attach-detach controller) | 0.5 s |
| kubelet sees the attachment in node status | 1.4 s |
| NodeStage + mount (no mkfs) | 0.5 s |
| gVisor sandbox boot, runner start, browser probe, broker hello | ~2 s |

Back-to-back binds that each trigger a formatter refill on the same nodes took 9–11 s: kubelet's volume work queued
behind the formatters' first mounts. So: refill is paced (at most one formatter per node at a time, and none
while a bind is in flight on that node), and the cold target is revised to **< 5 s**. The warm pool (D67) is what
delivers the sub-second path; cold starts are the fallback when it's drained. Follow-ups: the runner connects to the
broker before probing the browser; RBD attach latency could be removed with node-local workspaces (trading away
resume on another node).

### Measured after SB-04 (mcnug, pool 2, 7 sequential binds)

Warm binds 87–208 ms end to end. Cold binds 4.1, 9.5 and 6.9 s: each cold bind ran while the pod refill (debounced 2 s after the warm claims) was booting replacement pool pods on the same nodes, so the cold pod's attach, mount and gVisor start queued behind them. Pacing refills by time can't fix a steady stream of binds; the cold path has to stop competing with the pool.

**D69 · A cold bind adopts a booting pool pod.** When no online pool runner is free, `bind` claims the oldest unclaimed pool runner whose pod is live but not yet online (same skip-locked claim, without the online filter) and waits for it with the normal `waitOnline`; it only creates a fresh sandbox when no pool pod exists at all. The pod refill starts at most one pool pod per pass, so a claim burst never puts more than one extra boot on the cluster. Pool pods are scheduled with the default spread, so the adopted pod is no worse placed than a fresh one.

### Measured after SB-05 (mcnug, pool 2, 7 sequential binds)

Warm binds 96–219 ms end to end. The two cold binds (the refill debounce had not started a pool pod yet, so there was nothing to adopt) took about 10 s. The kubelet journal shows the RBD attach finishing in 0.5 s, then about 7 s before the kubelet started mounting the volume. The suspected cause is the kubelet's attach-confirmation retry backoff under load, but this is not confirmed. It is outside Hector. Skipping the attach step with `attachRequired: false` on the Rook RBD Driver would remove it, but that applies cluster-wide; the admin chose not to change storage for now. Cold binds stay above the 5 s target, and warm binds meet theirs.

## Installing software (D70)

**D70 · Agents install anything with Nix, stored on the workspace volume.** The sandbox image ships common tools (bun with `bun`/`bunx`/`node` wrappers, Python with pip user installs, ripgrep, ffmpeg, procps and the like) and a static `nix` binary. `/nix` is the workspace PVC's `.nix` directory mounted via `subPath`. Installs therefore persist with the thread, like the rest of `/workspace`. They need no root, and the root filesystem stays read-only. Agents run `nix profile add nixpkgs#<pkg>`; `~/.nix-profile/bin` is on `PATH`.

- The image builds `pkgsStatic.nix` in a pinned `nixos/nix` stage from a pinned nixpkgs revision (cache.nixos.org has it, so nothing compiles) and copies the single binary to `/usr/local/bin/nix`.
- `/etc/nix/nix.conf`: `experimental-features = nix-command flakes`, `store = local`, `sandbox = false`, `build-users-group =` (empty), `auto-optimise-store = true`. `store = local` matters: with `auto`, a fresh empty `/nix` makes Nix fall back to a chroot store under `~/.local/share/nix`, which can't run binaries.
- `/etc/nix/registry.json` pins `nixpkgs` to the image's nixpkgs revision, so `nixpkgs#x` resolves without a network lookup of the global registry, and the same image always gives the same versions.
- An init container (sandbox image, uid 10001) runs `install -d /workspace/.nix` before the runner starts. kubelet would otherwise create the `subPath` directory as root, and Nix couldn't write it. This applies to every sandbox pod (cold, resumed, pool) and adds a short step to the cold path only; warm pool pods have already paid it.
- Nix closures are large (glibc, perl and so on: `hello` plus `cowsay` came to about 490 MB), so the workspace PVC default rises from 5 Gi to 20 Gi. Ceph RBD is thin-provisioned, so the cost is what's used. Existing volumes keep their size.
- Measured locally: the first `nix profile add` of a small package took about 20 s (nixpkgs tarball plus closure); later adds took under 1 s.
