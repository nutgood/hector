import type { ModelRef } from '@hector/agent-core';
import { buildChain, usableChain } from './engine';

export const MAX_CHAIN_ENTRIES = 5;

export interface ChainProvider {
  models: string[];
  runnerId: string | null;
}

// Providers must be in created_at order; callers load them that way.
function implicitDefault(providers: Map<string, ChainProvider>): ModelRef[] {
  const chain: ModelRef[] = [];
  for (const [providerId, provider] of providers) {
    if (provider.runnerId !== null) {
      continue;
    }
    for (const modelId of provider.models) {
      if (chain.length === MAX_CHAIN_ENTRIES) {
        return chain;
      }
      chain.push({ providerId, modelId });
    }
  }
  return chain;
}

export function resolveChain(
  threadModel: string | null,
  userChain: string[],
  instanceDefault: string[],
  providers: Map<string, ChainProvider>,
): ModelRef[] {
  const sources = [buildChain(threadModel, userChain), buildChain(null, instanceDefault), implicitDefault(providers)];
  for (const source of sources) {
    const usable = usableChain(source, providers);
    if (usable.length > 0) {
      return usable;
    }
  }
  return [];
}
