import { z } from 'zod';
import { childDepth, queuePursuit } from '../pursuits/queue';
import { type BackgroundTurn, type ToolDefinition, toolError } from './registry';

const pursuitStartInput = z.object({
  title: z.string().trim().min(1).max(120),
  goal: z.string().trim().min(1).max(2000),
  why: z.string().trim().min(1).max(300),
});

export const pursuitTools: ToolDefinition[] = [
  {
    spec: {
      name: 'pursuit_start',
      description:
        'Queue a Pursuit: a background research or build run that ends with one deliverable in the inbox. goal says what to do, why is the one-line "Noticed ..." reason shown to the user.',
      inputSchema: pursuitStartInput,
    },
    tier: 2,
    taints: false,
    async execute({ deps, auth, background }, input) {
      if (background === null || !offersPursuitStart(background)) {
        return toolError('pursuit_start is only available in heartbeat and Pursuit runs');
      }
      const request = pursuitStartInput.parse(input);
      const parentId = background.pursuitId;
      const depth = parentId === undefined ? 0 : await childDepth(deps, auth, parentId);
      if (depth === null) return toolError('not_found');
      const result = await queuePursuit(deps, auth, { ...request, parentId, depth });
      if (!result.ok) return toolError(result.reason);
      return { output: { id: result.id, status: 'queued' }, isError: false };
    },
  },
];

function offersPursuitStart(background: BackgroundTurn): boolean {
  return background.itemKind === 'heartbeat' || background.pursuitId !== undefined;
}

export function pursuitToolsFor(background: BackgroundTurn | null): ToolDefinition[] {
  return background !== null && offersPursuitStart(background) ? pursuitTools : [];
}
