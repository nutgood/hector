# P3.5 · Browser (M3.5)

Design: `docs/design/10-browser.md`. Decisions D38–D41. One codex review.

- **B-01 · Runner browser.** Per-user `@playwright/mcp` instances, `hector runner browser install`, the `browser` capability, routing to each user's instance, the `browser_*` tool tiers and taint, the takeover tool, and the approvals `kind`/`reason` columns.
- **B-02 · Live view.** `browser.live` and `browser.input` RPCs, the CDP screencast on the runner, and the API WebSocket relay.
- **B-03 · UI.** Live view, takeover card, browser tool rows and the Watch button. Must keep the 9/10 house-style bar.
- **B-04 · Sandbox headless Chromium.** The sandbox image gets Chromium; the kind smoke runs a browser snapshot.
- **M3.5 review.**
