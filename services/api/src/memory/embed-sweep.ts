import { embed } from '@hector/agent-core';
import { and, eq, instanceSettings, isNull, memoryChunks, ne, or, sql } from '@hector/db';
import { ModelId } from '@hector/protocol';
import { loadProviderConfigs } from '../chat/providers';
import type { Deps } from '../deps';
import { splitModelId } from '../routes/models';

export async function embeddingModel(deps: Deps): Promise<string | null> {
  const rows = await deps.db.auth
    .select()
    .from(instanceSettings)
    .where(eq(instanceSettings.key, 'embeddingModel'))
    .limit(1);
  const parsed = ModelId.safeParse(rows[0]?.value);
  return parsed.success ? parsed.data : null;
}

export async function clearEmbeddings(deps: Deps): Promise<void> {
  await deps.db.auth.update(memoryChunks).set({ embedding: null, embeddingModel: null });
}

export async function embedTexts(deps: Deps, model: string, texts: string[]): Promise<number[][]> {
  const providers = await loadProviderConfigs(deps, null);
  return embed({ model: splitModelId(model), providers, texts });
}

export async function queryEmbedding(
  deps: Deps,
  query: string,
): Promise<{ model: string; vector: number[] } | undefined> {
  if (query.trim() === '') {
    return undefined;
  }
  try {
    const model = await embeddingModel(deps);
    if (model === null) {
      return undefined;
    }
    const vector = (await embedTexts(deps, model, [query]))[0];
    if (vector === undefined) {
      return undefined;
    }
    return { model, vector };
  } catch (err) {
    deps.logger.warn({ err }, 'query embedding failed');
    return undefined;
  }
}

async function embedRows(deps: Deps, model: string, rows: { id: string; text: string }[]): Promise<void> {
  if (rows.length === 0) return;
  const vectors = await embedTexts(
    deps,
    model,
    rows.map((row) => row.text),
  );
  for (const [index, row] of rows.entries()) {
    const vector = vectors[index];
    if (vector === undefined) throw new Error('Embedding response omitted a vector');
    await deps.db.auth
      .update(memoryChunks)
      .set({ embedding: vector, embeddingModel: model })
      .where(
        and(
          eq(memoryChunks.id, row.id),
          sql`exists (select 1 from instance_settings where key = 'embeddingModel' and value = to_jsonb(${model}::text))`,
        ),
      );
  }
}

export async function embedMemoryFile(deps: Deps, fileId: string): Promise<void> {
  try {
    const model = await embeddingModel(deps);
    if (model === null) return;
    const rows = await deps.db.auth
      .select({ id: memoryChunks.id, text: memoryChunks.text })
      .from(memoryChunks)
      .where(eq(memoryChunks.fileId, fileId));
    for (let i = 0; i < rows.length; i += 64) await embedRows(deps, model, rows.slice(i, i + 64));
  } catch (err) {
    deps.logger.warn({ err }, 'memory embedding failed');
  }
}

export async function sweepEmbeddings(deps: Deps): Promise<void> {
  const model = await embeddingModel(deps);
  if (model === null) return;
  for (;;) {
    const rows = await deps.db.auth
      .select({ id: memoryChunks.id, text: memoryChunks.text })
      .from(memoryChunks)
      .where(or(isNull(memoryChunks.embeddingModel), ne(memoryChunks.embeddingModel, model)))
      .limit(64);
    if (rows.length === 0) return;
    await embedRows(deps, model, rows);
    if ((await embeddingModel(deps)) !== model) return;
  }
}
