import { withUser } from '@hector/db';
import type { MemoryScope } from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { queryEmbedding } from '../memory/embed-sweep';
import { getFile, searchMemory } from '../memory/store';

export const alwaysLoadedFiles: { scope: MemoryScope; path: string }[] = [
  { scope: 'personal', path: 'about.md' },
  { scope: 'personal', path: 'preferences.md' },
  { scope: 'household', path: 'about.md' },
];

export async function buildSystemPrompt(deps: Deps, auth: UserContext, query: string): Promise<string> {
  const embedding = await queryEmbedding(deps, query);
  return withUser(deps.db.app, auth, async (tx) => {
    const files = [];
    for (const loc of alwaysLoadedFiles) {
      const file = await getFile(tx, { ...loc, userId: auth.userId }, deps.clock.now());
      files.push(`[${loc.scope}/${loc.path}]\n${file.content.slice(0, 2000)}`);
    }
    const notes = query.trim() === '' ? [] : await searchMemory(tx, query, 6, embedding);
    const relevant = notes.filter(
      (note) => !alwaysLoadedFiles.some((loc) => loc.scope === note.scope && loc.path === note.path),
    );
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
