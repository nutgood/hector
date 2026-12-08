# P3 · Runners and tools (M3)

Design: `docs/design/09-runners.md`. Decisions D31–D37. Cloud implementers for the big cards. One codex review.

- **M3-01 · Runner protocol, broker, pairing.** Protocol schemas, the `runners`/`runner_pairings`/`approvals` migration,
  the `broker` subcommand and internal RPC, the pairing API, and the chart (broker Deployment, ingress route, internal
  token).
- **M3-02 · CLI `hector`.** Pair, `runner run` (exec, fs with allow and deny lists, mcp stub, reconnect), launchd and
  systemd install, and the cross-compiled binaries. Deps: M3-01.
- **M3-03 · Tool layer.** Runner tools, the trust/tier/taint policy, approvals that wait in the turn, the approvals API,
  thread runner binding, bypass setting, and SSE events. Deps: M3-01.
- **M3-04 · Web search and fetch.** Deps: M3-03's registry. Can start right after M3-01 by mocking the registry.
- **M3-05 · MCP.** stdio servers on runners plus remote HTTP servers in the control plane, turned into tools. Deps: M3-02, M3-03.
- **M3-06 · Runner inference.** The models capability, auto-registered providers and `runnerFetch`. Deps: M3-02.
- **M3-07 · k8s sandbox runners.** On-demand pods, the reaper, RBAC, netpol, and the kind smoke step. Deps: M3-02, M3-03.
- **M3-08 · UI.** Pairing, runners settings, runner picker, approval cards, terminal and source rendering. Deps: M3-03 and the UI redesign.
- **M3 review.**
