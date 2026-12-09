# M9 · Fast sandboxes

Design: [17-sandbox-pool.md](../design/17-sandbox-pool.md). Exit: sandboxes run under gVisor on the real cluster; a warm
bind is online in < 500 ms p95, a cold bind in < 5 s p95 and a resume in < 5 s p95 on the real cluster (measured from
the `sandbox ready` log over 20 binds each); kind smoke covers warm and cold.

```
SB-01 runtime class + online wait + pre-pull ──► SB-02 volume pool ──► SB-03 warm pod pool
```

### SB-01 · Runtime class, online wait, pre-pull
- **Deps:** none
- **Read:** 17-sandbox-pool D63–D65, D68; 09-runners D37; `services/api/src/runners/sandbox.ts`, `integration-pods.ts`, `broker.ts`, `broker-client.ts`; `packages/core/src/config.ts`; `deploy/helm/hector` (`_helpers.tpl` sandbox env, `sandbox.yaml`, values + schema); `mise.toml` `helm:check`
- **Do:** `HECTOR_SANDBOX_RUNTIME_CLASS` config + `runtimeClassName` on every pod the API creates in the sandbox namespace; the broker `GET /internal/runners/:id/online?waitMs=` long-poll and `ensureRunning` using it; the `sandbox ready` log with `path` and `ms`; Helm `sandbox.runtimeClassName` and the `sandbox.prePull` DaemonSet + its deny-all NetworkPolicy.
- **Accept:** unit tests: pod specs carry the runtime class only when set; the long-poll resolves on hello and times out. Itest: `ensureRunning` returns within 200 ms of a fake runner's hello. `helm:check` gains renders with `sandbox.runtimeClassName=gvisor` and pre-pull on/off. kind smoke green.

### SB-02 · Volume pool
- **Deps:** SB-01
- **Read:** D66; `runners/sandbox.ts`, `store.ts`, `reaper.ts`; `packages/db` runner schema; the runner CLI entry (`apps/cli`, `runner run --sandbox`)
- **Do:** `runners.workspace_claim` migration; `runner format-workspace` CLI subcommand (writes `/workspace/.hector-workspace` and exits 0); pool volume creation via formatter pods, claim by labelled PVC with optimistic concurrency, fallback to the old path; refill to `sandbox.pool.volumes` (Helm → `HECTOR_SANDBOX_POOL_VOLUMES`, default 3) under an advisory lock; reaper ignores unclaimed pool PVCs and cleans failed formatter pods.
- **Accept:** itests with the fake k8s client: two concurrent binds never get the same volume; a 409 on the label patch moves to the next volume; an empty pool falls back; refill tops up to the target and skips while the lock is held elsewhere. kind smoke green.

### SB-03 · Warm pod pool
- **Deps:** SB-02
- **Read:** D67, D68; `runners/sandbox.ts`, `store.ts`, `reaper.ts`, `broker.ts`; RLS migrations for `runners`; `scripts/smoke.ts` sandbox steps
- **Do:** `owner_id` nullable + `pooled_at` + check constraint migration (RLS unchanged; add an itest that a pool row is invisible to every user); pool pod creation with a pool volume; claim in `bind` (skip-locked, online ids from the broker); label patching after claim; refill loop (`sandbox.pool.pods`, default 2) with image/age recycling; reaper skips pool pods. Smoke: a warm bind online < 500 ms, then with the pool drained a cold bind < 10 s.
- **Accept:** itests: concurrent binds claim distinct pool runners; an offline pool runner is never claimed; a claimed runner is bound to exactly one owner and thread; pool rows invisible under RLS; recycling replaces a pool pod with a stale image. kind smoke green with the new timing assertions.

### SB-04 · Pace refills, connect before the browser probe
- **Deps:** SB-03
- **Read:** 17-sandbox-pool § "Measured after SB-02"; `runners/volume-pool.ts`, the SB-03 pod refill, `sandbox.ts`; the runner CLI startup (`apps/cli`, `runner run --sandbox`, where it logs `browser status=` and `connected`)
- **Do:** at most one formatter pod per node at a time (`nodeName` unset: track running formatters by `spec.nodeName` once scheduled, and start new ones only while fewer than `nodes` are in flight); refill (volumes and pods) waits 2 s after the last claim before starting work, so a burst of binds isn't slowed by the refill it triggers. The runner sends its hello before probing the browser and reports browser readiness in a later status frame (the broker already accepts status updates; check `RunnerHello`/status in `@hector/protocol`).
- **Accept:** itests with the fake k8s client for the pacing rules; a runner unit test that hello is sent before the browser probe resolves. On mcnug: 5 back-to-back cold binds (pool pods 0) each < 5 s.

### SB-05 · Cold binds adopt booting pool pods
- **Deps:** SB-04
- **Read:** 17-sandbox-pool § "Measured after SB-04", D69; `runners/store.ts` (`claimPoolRunner`), `runners/sandbox.ts` (`bind`, `claimWarmRunner`, `waitOnline`), `runners/pod-pool.ts`
- **Do:** `bind` tries an online pool runner first; else claims the oldest unclaimed pool runner with a live pod (not online yet), removes its pool labels, logs `sandbox ready path:'adopted'` once online, and returns it (the caller already waits for online). Only with no pool runner at all does it take the cold path. Pod refill starts at most one pool pod per pass (the debounce and tick drive further passes); the never-online recycle must not delete a claimed runner (already guarded by `deleteUnclaimedPoolRunner`).
- **Accept:** itests: with only a booting pool pod, two concurrent binds get distinct runners, one adopted and one cold; adopted runner comes online without a new pod being created; refill starts one pod per pass. Smoke drained-pool step still green. On mcnug: 7 sequential binds with pool 2, every bind < 5 s.

### SB-06 · Pick a sandbox from the runner picker
- **Deps:** SB-05
- **Read:** 09-runners § D37; `services/api/src/routes/threads.ts` (`resolveRunner`, `runnerId: 'sandbox'`), `services/api/src/routes/runners.ts` (runner list), `packages/protocol/src/runner.ts` (`RunnerList`), `packages/protocol/src/chat.ts` (`UpdateThreadRequest.runnerId`), `apps/web/src/chat/Pickers.tsx` (`RunnerPicker`), `apps/web/src/chat/ChatView.tsx` (draft binding), `apps/mobile/src/features/threads/RunnerPickerScreen.tsx`, `packages/client/src/runner-format.ts`
- **Problem:** the API binds a thread to a new sandbox with `runnerId: 'sandbox'`, but no client offers it. The pickers list only existing runners, so a user without a personal runner sees none, and sandboxes bound to other threads show up but fail with 400.
- **Do:**
  - `GET /api/v1/runners` also returns `sandboxEnabled: boolean` (true when the API has a sandbox manager). Run `mise run gen` after changing the shape.
  - The web and mobile pickers show a "Sandbox" entry (cloud icon, subtitle "Isolated Linux workspace with a browser") when `sandboxEnabled`. Selecting it saves `runnerId: 'sandbox'` with `cwd` null; it works for drafts (applied when the thread is created) and existing threads.
  - A thread bound to its own sandbox shows that runner as the selected "Sandbox" entry, with its online dot.
  - Sandbox runners bound to other threads, and integration runners, are hidden from the picker; Settings › Runners still lists the user's sandboxes.
  - Skip the cwd check for sandbox: a sandbox has no folder field, and it works in its own workspace.
- **Accept:**
  - Unit tests for the picker filtering in `@hector/client`.
  - An api itest for `sandboxEnabled` true and false.
  - Web build green.
  - Selecting "Sandbox" on a new thread binds it, and the thread's runner shows as Sandbox.

### SB-07 · Nix in the sandbox
- **Deps:** SB-06
- **Read:** 17-sandbox-pool § D70; `Dockerfile` (stage `hector-sandbox`); `services/api/src/runners/sandbox.ts` (`runnerPod`, `SANDBOX_STORAGE`, security contexts, `formatterPod`); `scripts/smoke.ts` (sandbox steps)
- **Do:**
  - **Dockerfile:**
    - New stage `FROM nixos/nix:2.31.2@sha256:29fc5fe207f159ceb0143c25c19c774062fee02ce5eda118f3067547b3054894 AS nix-static`. It runs `nix --extra-experimental-features 'nix-command flakes' build --no-link --print-out-paths github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41#pkgsStatic.nix`; the output has two lines, so drop the `-man` one. Copy `bin/nix` (`cp -L`) out of it.
    - The sandbox stage copies the binary to `/usr/local/bin/nix`.
    - It writes `/etc/nix/nix.conf` per D70 and `/etc/nix/registry.json` mapping `nixpkgs` to `github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41` (version 2 registry format).
    - It creates `/nix` owned by 10001.
    - It prepends `/workspace/.nix-profile/bin` to the existing `PATH`.
  - **Pod spec (all sandbox runner pods, incl. pool pods):**
    - Add a second `workspace` volumeMount at `/nix` with `subPath: .nix`.
    - Add an init container `nix-dir`: same image, same security context, mounts the workspace at `/workspace`, command `install -d /workspace/.nix`, small resources.
    - Formatter pods are unchanged.
  - **Volume size:** `SANDBOX_STORAGE` becomes `20Gi`. Pool volumes use the same size; update the tests that pin 5Gi.
  - **Smoke:** the sandbox shell step also runs `nix --version` and `test -w /nix/store || test -w /nix`.
- **Accept:**
  - `mise run check` and `mise run test:integration` are green.
  - Local `docker build --target hector-sandbox .` succeeds, and in that image `nix --version` prints 2.31.5.
  - Kind smoke is green.
