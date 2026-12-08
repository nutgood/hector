import { withUser } from '@hector/db';
import { MemoryPath, MemoryScope } from '@hector/protocol';
import { z } from 'zod';
import { embedMemoryFile, queryEmbedding } from '../memory/embed-sweep';
import { getFile, listFiles, searchMemory, writeAgentFile } from '../memory/store';
import type { ToolDefinition } from './registry';

const location = z.object({ scope: MemoryScope, path: MemoryPath });
const search = z.object({ query: z.string().trim().min(1).max(200) });
const write = location.extend({ content: z.string().max(65536), mode: z.enum(['replace', 'append']) });
const list = z.object({ scope: MemoryScope.optional() });

export const memoryTools: ToolDefinition[] = [
  {
    spec: { name: 'memory_search', description: 'Search memory for relevant notes', inputSchema: search },
    tier: 1,
    taints: false,
    async execute({ deps, auth }, input) {
      const { query } = search.parse(input);
      const embedding = await queryEmbedding(deps, query);
      const output = await withUser(deps.db.app, auth, (tx) => searchMemory(tx, query, 8, embedding));
      return { output, isError: false };
    },
  },
  {
    spec: { name: 'memory_read', description: 'Read a memory file', inputSchema: location },
    tier: 1,
    taints: false,
    async execute({ deps, auth }, input) {
      const loc = location.parse(input);
      const file = await withUser(deps.db.app, auth, (tx) =>
        getFile(tx, { ...loc, userId: auth.userId }, deps.clock.now()),
      );
      return { output: { content: file.content, version: file.version }, isError: false };
    },
  },
  {
    spec: { name: 'memory_write', description: 'Replace or append to a memory file', inputSchema: write },
    tier: 2,
    taints: false,
    async execute({ deps, auth }, input) {
      const value = write.parse(input);
      const file = await withUser(deps.db.app, auth, (tx) =>
        writeAgentFile(tx, { ...value, userId: auth.userId, now: deps.clock.now() }),
      );
      await embedMemoryFile(deps, file.id);
      return { output: { version: file.version }, isError: false };
    },
  },
  {
    spec: { name: 'memory_list', description: 'List memory files', inputSchema: list },
    tier: 1,
    taints: false,
    async execute({ deps, auth }, input) {
      const { scope } = list.parse(input);
      const files = await withUser(deps.db.app, auth, (tx) => listFiles(tx, scope));
      return {
        output: files.map((file) => ({ scope: file.scope, path: file.path, updatedAt: file.updatedAt.toISOString() })),
        isError: false,
      };
    },
  },
];
