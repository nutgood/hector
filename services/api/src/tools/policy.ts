export type Tier = 1 | 2 | 3 | 4;

export function asTier(value: number): Tier {
  return value === 1 || value === 2 || value === 3 ? value : 4;
}
export type RunnerKind = 'personal' | 'sandbox' | 'none';
export type AdminOverride = 'allow' | 'deny' | null;
export type Decision = 'allow' | 'ask' | 'deny';

export interface PolicyInput {
  tier: Tier;
  runnerKind: RunnerKind;
  bypass: boolean;
  tainted: boolean;
  adminOverride: AdminOverride;
}

export function decide({ tier, runnerKind, bypass, tainted, adminOverride }: PolicyInput): Decision {
  if (adminOverride === 'deny') return 'deny';
  if (tainted && tier >= 3) return 'ask';
  if (adminOverride === 'allow') return 'allow';
  if (bypass) return 'allow';
  if (runnerKind === 'personal') return tier === 1 ? 'allow' : 'ask';
  if (runnerKind === 'none') return tier >= 3 ? 'ask' : 'allow';
  return tier === 4 ? 'ask' : 'allow';
}
