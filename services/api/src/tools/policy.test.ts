import { expect, test } from 'bun:test';
import { type AdminOverride, type Decision, decide, type RunnerKind, type Tier } from './policy';

type Row = [clean: Decision, bypass: Decision, tainted: Decision, taintedBypass: Decision];

const personal: Record<Tier, Row> = {
  1: ['allow', 'allow', 'allow', 'allow'],
  2: ['ask', 'allow', 'ask', 'allow'],
  3: ['ask', 'allow', 'ask', 'ask'],
  4: ['ask', 'allow', 'ask', 'ask'],
};

const sandbox: Record<Tier, Row> = {
  1: ['allow', 'allow', 'allow', 'allow'],
  2: ['allow', 'allow', 'allow', 'allow'],
  3: ['allow', 'allow', 'ask', 'ask'],
  4: ['ask', 'allow', 'ask', 'ask'],
};

const controlPlane: Record<Tier, Row> = {
  1: ['allow', 'allow', 'allow', 'allow'],
  2: ['allow', 'allow', 'allow', 'allow'],
  3: ['ask', 'allow', 'ask', 'ask'],
  4: ['ask', 'allow', 'ask', 'ask'],
};

const adminAllow: Record<Tier, Row> = {
  1: ['allow', 'allow', 'allow', 'allow'],
  2: ['allow', 'allow', 'allow', 'allow'],
  3: ['allow', 'allow', 'ask', 'ask'],
  4: ['allow', 'allow', 'ask', 'ask'],
};

const adminDeny: Record<Tier, Row> = {
  1: ['deny', 'deny', 'deny', 'deny'],
  2: ['deny', 'deny', 'deny', 'deny'],
  3: ['deny', 'deny', 'deny', 'deny'],
  4: ['deny', 'deny', 'deny', 'deny'],
};

const expected: Record<RunnerKind, Record<'none' | 'allow' | 'deny', Record<Tier, Row>>> = {
  personal: { none: personal, allow: adminAllow, deny: adminDeny },
  sandbox: { none: sandbox, allow: adminAllow, deny: adminDeny },
  none: { none: controlPlane, allow: adminAllow, deny: adminDeny },
};

const tiers: Tier[] = [1, 2, 3, 4];
const columns: [column: 0 | 1 | 2 | 3, bypass: boolean, tainted: boolean][] = [
  [0, false, false],
  [1, true, false],
  [2, false, true],
  [3, true, true],
];

for (const [kind, byOverride] of Object.entries(expected) as [RunnerKind, (typeof expected)[RunnerKind]][]) {
  for (const [overrideKey, table] of Object.entries(byOverride) as ['none' | 'allow' | 'deny', Record<Tier, Row>][]) {
    const adminOverride: AdminOverride = overrideKey === 'none' ? null : overrideKey;
    for (const tier of tiers) {
      for (const [column, bypass, tainted] of columns) {
        const want = table[tier][column];
        test(`${kind} tier ${tier} bypass=${bypass} tainted=${tainted} override=${overrideKey} → ${want}`, () => {
          expect(decide({ tier, runnerKind: kind, bypass, tainted, adminOverride })).toBe(want);
        });
      }
    }
  }
}
