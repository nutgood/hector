import { z } from 'zod';

export const HealthResponse = z.object({ ok: z.literal(true) });
export type HealthResponse = z.infer<typeof HealthResponse>;

export const ReadyResponse = z.object({ ok: z.boolean() });
export type ReadyResponse = z.infer<typeof ReadyResponse>;
