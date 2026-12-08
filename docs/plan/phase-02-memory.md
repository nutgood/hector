# P2 · Memory (M2)

Design: `docs/design/08-memory.md`. Decisions D27–D30. One codex review at the end.

### M2-01 · Memory data, store, versioning, chunking, FTS search and the HTTP API
- Migration `0005` with the `vector` extension (also in the chart's CNPG `postInitApplicationSQL` and in `createTestDatabase`).
- RLS, the store, the routes and export.

### M2-02 · Embeddings and hybrid search
- Deps: M2-01.
- agent-core `embed`, admin settings, embedding on write, the backfill sweep and rank fusion.

### M2-03 · Tool loop and memory tools
- Deps: M2-01.
- agent-core tool steps, the tool registry, the memory tools, recall injection, persisting `parts` and the SSE tool events.

### M2-04 · Memory screen and tool rows in chat
- Deps: M2-01, M2-03, and the UI redesign.

### M2 review
One codex pass, then a fix task.
