# 08 · Memory (M2)

Scope (SPEC §6, §11 M2): personal and household markdown memory, recall with pgvector, memory tools, and the Memory screen.
Decisions D27–D30. Keep it simple: one table of files, a versions table and a chunks table. Recall is Postgres
full-text search, plus vectors when an embedding model is configured. Memory tools run in the API process.

## Decisions

- **D27 (answers SPEC §12 "Memory storage"):** markdown lives **in Postgres** (`memory_files` with full version
  history). There are no per-user git repos. Export as a zip or tarball is in scope; git sync stays "Later".
- **D28:** recall is **hybrid and works with no embedding model**. Postgres full-text search (`tsvector`, `simple`
  config) is always on. When the admin picks an embedding model, chunks also get vectors and the scores are fused with
  reciprocal-rank fusion. Search is exact (no ANN index), which is fine at household scale. The `vector` column has no
  fixed dimension, and searches filter on `embedding_model`.
- **D29:** the **chat loop becomes multi-step with tools** (D21 shape). Tools are declared without `execute`; agent-core
  returns tool calls; the API executes the built-in tools in-process, appends the results and continues. The cap is
  `HECTOR_MAX_TOOL_STEPS` (default **25**). It's a safety valve against tool loops, not a budget, so hitting it isn't an
  error: the turn ends `complete` with a final assistant note `Stopped after 25 tool steps. Say "continue" to keep going.` Memory tools are tier 1 (read) and tier 2 (write in own scope), so they need no approval
  (SPEC §10.2).
- **D30:** the instance-level settings table `instance_settings(key text pk, value jsonb)` holds `embeddingModel`
  (`providerId/modelId` or null). It's admin-only.

## Data (migration `0005`, with RLS)

| Table | Columns | RLS (`hector_app`) |
|---|---|---|
| `memory_files` | `id`, `scope` (`personal` \| `household`), `owner_id` (users, null for household), `path` text, `content` text, `version` int, `updated_by` uuid, `updated_via` (`user` \| `agent`), `updated_at`. Unique on (`scope`, `owner_id`, `path`), with nulls not distinct. | select/insert/update/delete: `scope = 'household' or owner_id = hector_uid()`; insert check: `(scope='personal' and owner_id = hector_uid()) or (scope='household' and owner_id is null)` |
| `memory_versions` | `id`, `file_id` → memory_files cascade, `version`, `content`, `author_id`, `via`, `created_at` | select: through the file's visibility (`exists` on memory_files); insert: same; no update or delete |
| `memory_chunks` | `id`, `file_id` cascade, `ord` int, `text`, `tsv` tsvector (generated, `to_tsvector('simple', text)`, with a GIN index), `embedding` vector null, `embedding_model` text null | the same visibility as the file (an `exists` join); this table is written only by the server |
| `instance_settings` | `key`, `value` jsonb | select: everyone; write: admin |

The `vector` extension is created in this migration (`create extension if not exists vector`). It needs a superuser or
the CNPG `postInitApplicationSQL` path, so the chart adds it to the `bootstrap.initdb.postInitApplicationSQL` list, and
`createTestDatabase` creates it as admin.

## Rules

- **Paths:** `^[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9_-]*){0,2}\.md$`, so at most 3 segments, lowercase. Content is at most 64 KiB.
- **Standard files:**
  - created lazily on first read as empty templates: `about.md`, `interests.md`, `preferences.md`, `people.md` (personal), and `about.md` (household)
  - the template is a `# Title` line plus a one-line hint
- **Writes:**
  - Each write bumps `version`, inserts a `memory_versions` row and re-chunks the file. Chunks follow markdown headings,
    then split at about 800 characters.
  - Each write embeds the chunks synchronously when an embedding model is set. If embedding fails, the chunks are kept
    without vectors, and a sweep at startup and every 10 min backfills them.
  - Optimistic concurrency: `PUT` takes `baseVersion` and returns 409 `conflict` on a mismatch.
- **Agent scope:** the agent acts for the turn's user. It can only see that user's personal files and the household
  files. RLS guarantees this, because every memory tool runs inside `withUser`.

## Recall (each turn)

1. **Always loaded:** personal `about.md` and `preferences.md`, plus household `about.md`, each truncated to 2,000
   characters, in a `# Memory` section of the system prompt.
2. **Search:** the user's new message is the query, and the top 6 chunks come from personal plus household memory.
   They're appended as `## Relevant notes` with `[scope/path]` headers. Skip any chunk whose file is already in the
   always-loaded set.
3. The system prompt tells the model it can read, write and search memory, and that it should write durable facts the
   user shares: preferences, people and plans.

## Tools (`services/api/src/tools/memory.ts`)

| Tool | Input | Output |
|---|---|---|
| `memory_search` | `{ query: string(1..200) }` | up to 8 `{ scope, path, snippet }` |
| `memory_read` | `{ scope, path }` | `{ content, version }` or `not_found` |
| `memory_write` | `{ scope, path, content, mode: 'replace' \| 'append' }` | `{ version }` |
| `memory_list` | `{ scope? }` | `{ scope, path, updatedAt }[]` |

Each tool has a zod input schema, converted for the model through agent-core. Errors come back to the model as
`{ error: string }` tool results; they are never thrown out of the turn.

## Agent loop changes (agent-core and the API)

- `streamChat` gains `tools: ToolSpec[]` (name, description, zod input schema) and emits new events:
  `{ type: 'tool-call', id, name, input }` when the model finishes a call. The stream then ends that step with
  `{ type: 'step-finish', reason: 'tool-calls' }`.
- The API loop works like this:
  1. Run a step.
  2. Execute each tool call through the registry.
  3. Append the assistant tool-call message and the tool-result messages.
  4. Run the next step.
  5. Stop on a text-only finish, at the step cap, or on cancel.
  
  Fallback across the chain still applies only before the first output of the **turn**.
- **Persistence:** `messages` gains `parts jsonb`: `{ type: 'text', text }`, `{ type: 'tool-call', id, name, input }`
  and `{ type: 'tool-result', id, output, isError }`. `content` stays the concatenated text, for display and search.
  History given back to the model includes the tool parts.
- **SSE** adds the `tool-call` and `tool-result` events (both in protocol `StreamEvent`), so the UI can show
  `memory_write · personal/preferences.md`.

## Embeddings

- `agent-core` `embed(input: { model: ModelRef; providers; texts: string[] }): Promise<number[][]>` wraps the AI SDK
  `embedMany`. OpenAI-compatible and OpenAI providers support it; Anthropic doesn't, so it isn't offered.
- Admin API: `GET`/`PUT /api/v1/admin/settings` with `{ embeddingModel: ModelId | null }`. Changing the model clears
  all vectors and lets the sweep re-embed.

## HTTP API (session, with specs registered)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/memory/files?scope=` | list, ordered by path |
| GET | `/api/v1/memory/files/:scope/*path` | `{ file: { scope, path, content, version, updatedAt, updatedVia } }` (lazy-creates standard files) |
| PUT | `/api/v1/memory/files/:scope/*path` | `{ content, baseVersion }` → the file; 409 on version mismatch |
| DELETE | `/api/v1/memory/files/:scope/*path` | 204; standard files can't be deleted (409) |
| GET | `/api/v1/memory/files/:scope/*path/versions` | `{ items: { version, via, authorName, createdAt }[] }` |
| GET | `/api/v1/memory/files/:scope/*path/versions/:version` | `{ content }` |
| POST | `/api/v1/memory/files/:scope/*path/restore` | `{ version }` → a new version with that content |
| GET | `/api/v1/memory/search?q=` | the same search the agent uses |
| GET | `/api/v1/memory/export` | a `.zip` of the user's personal and household files |
| GET, PUT | `/api/v1/admin/settings` | admin |

## UI (07-ui house style)

**Memory screen** (sidebar entry "Memory" on wide screens; a header icon on phone):
- Two `Section`s, `PERSONAL` and `HOUSEHOLD`, each an `Index` of files with a mono path and trailing meta
  `v12 · agent · 2h`.
- The file view shows the rendered markdown, with an "Edit" button that switches to a mono multiline editor.
  Saving sends `baseVersion`.
- A "History" `Sheet` holds an `Index` of versions, with view and "Restore".
- "New file" opens a path field.
- A search field at the top.

**Chat:** tool calls show as compact mono rows in the assistant block, for example
`→ memory_write personal/preferences.md · v4`, which expand to the input and output.

## Tests

- RLS: B can't see A's personal files, versions or chunks; both see household.
- Version conflict returns 409; restore creates a new version.
- Chunking table tests.
- FTS-only search works with no embedding model.
- Hybrid search with a mock embeddings endpoint.
- The tool loop against the mock provider scripting a tool call, then text: the tool runs, results persist in
  `parts`, and the SSE stream shows the tool events.
- The step limit.
- Recall injection appears in the request the mock received.
