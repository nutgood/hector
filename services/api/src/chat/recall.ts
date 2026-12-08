import { type Tx, withUser } from '@hector/db';
import type { MemoryScope } from '@hector/protocol';
import type { Deps } from '../deps';
import type { UserContext } from '../http/env';
import { queryEmbedding } from '../memory/embed-sweep';
import { getFile, listSkillHeads, type SkillHeadRow, searchMemory } from '../memory/store';

export const alwaysLoadedFiles: { scope: MemoryScope; path: string }[] = [
  { scope: 'personal', path: 'about.md' },
  { scope: 'personal', path: 'preferences.md' },
  { scope: 'household', path: 'about.md' },
];

const MAX_SKILLS = 50;
const SKILL_SUMMARY_CHARS = 120;
const SKILL_HEAD_CHARS = 400;

const SKILLS_INSTRUCTION =
  'Before acting, read a skill with memory_read when it is relevant. When you learn a repeatable procedure the user is likely to need again, write or improve a skill with memory_write under skills/. Keep one skill per file.';

function skillSummary(head: string): string {
  const line = head.split('\n').find((candidate) => candidate.trim() !== '') ?? '';
  return line.trim().slice(0, SKILL_SUMMARY_CHARS);
}

function newestFirst(a: SkillHeadRow, b: SkillHeadRow): number {
  return b.updatedAt.getTime() - a.updatedAt.getTime() || a.path.localeCompare(b.path);
}

async function skillsSection(tx: Tx, userId: string): Promise<string[]> {
  const found = [
    ...(await listSkillHeads(tx, 'personal', userId, MAX_SKILLS + 1, SKILL_HEAD_CHARS)),
    ...(await listSkillHeads(tx, 'household', userId, MAX_SKILLS + 1, SKILL_HEAD_CHARS)),
  ].sort(newestFirst);
  if (found.length === 0) {
    return [];
  }
  const lines = found.slice(0, MAX_SKILLS).map((skill) => `[${skill.scope}/${skill.path}] ${skillSummary(skill.head)}`);
  const truncated =
    found.length > MAX_SKILLS ? [`Only the ${MAX_SKILLS} newest skills are listed; use memory_list for the rest.`] : [];
  return ['## Skills', SKILLS_INSTRUCTION, [...lines, ...truncated].join('\n')];
}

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
    const skills = await skillsSection(tx, auth.userId);
    return [
      'You are Hector, a helpful personal assistant.',
      '# Memory',
      ...files,
      '## Relevant notes',
      ...relevant.map((note) => `[${note.scope}/${note.path}]\n${note.snippet}`),
      ...skills,
      'Use memory tools to read, search and write memory. Save durable facts the user shares, including preferences, people and plans.',
    ].join('\n\n');
  });
}
