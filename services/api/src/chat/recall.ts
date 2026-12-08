import { sql, withUser } from '@hector/db';
import type { MemoryScope } from '@hector/protocol';
import type { Deps } from '../deps';
import type { AuthContext } from '../http/env';
import { embeddingModel, embedTexts } from '../memory/embed-sweep';
import { getFile, searchMemory } from '../memory/store';

const always: { scope: MemoryScope; path: string }[] = [
  { scope: 'personal', path: 'about.md' },
  { scope: 'personal', path: 'preferences.md' },
  { scope: 'household', path: 'about.md' },
];

export async function buildSystemPrompt(deps: Deps, auth: AuthContext, query: string): Promise<string> {
  let embedding: { model: string; vector: number[] } | undefined;
  if (query.trim() !== '') {
    try {
      const model = await embeddingModel(deps);
      if (model !== null) {
        const vector = (await embedTexts(deps, model, [query]))[0];
        if (vector !== undefined) embedding = { model, vector };
      }
    } catch (err) {
      deps.logger.warn({ err }, 'query embedding failed');
    }
  }
  return withUser(deps.db.app, auth, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hector-memory-recall'))`);
    const files = [];
    for (const loc of always) {
      const file = await getFile(tx, { ...loc, userId: auth.userId }, deps.clock.now());
      files.push(`[${loc.scope}/${loc.path}]\n${file.content.slice(0, 2000)}`);
    }
    const notes = query.trim() === '' ? [] : await searchMemory(tx, query, 6, embedding);
    const relevant = notes.filter((note) => !always.some((loc) => loc.scope === note.scope && loc.path === note.path));
    return [
      'You are Hector, a helpful personal assistant.',
      '# Memory',
      ...files,
      '## Relevant notes',
      ...relevant.map((note) => `[${note.scope}/${note.path}]\n${note.snippet}`),
      'Use memory tools to read, search and write memory. Save durable facts the user shares, including preferences, people and plans.',
    ].join('\n\n');
  });
}
