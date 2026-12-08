import { z } from 'zod';
import { childDepth, queuePursuit } from '../pursuits/queue';
import { type BackgroundTurn, type ToolDefinition, toolError } from './registry';

const pursuitStartInput = z.object({
  title: z.string().trim().min(1).max(120),
  goal: z.string().trim().min(1).max(2000),
  why: z.string().trim().min(1).max(300),
});

export function pursuitStartTool(parentId: string | null): ToolDefinition {
  return {
    spec: {
      name: 'pursuit_start',
      description:
        'Queue a Pursuit: a background research or build run that ends with one deliverable in the inbox. goal says what to do, why is the one-line "Noticed ..." reason shown to the user.',
      inputSchema: pursuitStartInput,
    },
    tier: 2,
    taints: false,
    async execute({ deps, auth, tainted }, input) {
      const request = pursuitStartInput.parse(input);
      const depth = parentId === null ? 0 : await childDepth(deps, auth, parentId);
      if (depth === null) return toolError('not_found');
      const result = await queuePursuit(deps, auth, { ...request, parentId, depth, createdTainted: tainted });
      if (!result.ok) return toolError(result.reason);
      return { output: { id: result.pursuit.id, status: 'queued' }, isError: false };
    },
  };
}

export function pursuitToolsFor(background: BackgroundTurn | null): ToolDefinition[] {
  if (background === null) return [];
  if (background.pursuitId !== undefined) return [pursuitStartTool(background.pursuitId)];
  return background.itemKind === 'heartbeat' ? [pursuitStartTool(null)] : [];
}
