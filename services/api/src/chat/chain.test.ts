import { expect, test } from 'bun:test';
import type { ModelRef } from '@hector/agent-core';
import { type ChainProvider, resolveChain } from './chain';

const pa = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const pb = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const pr = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const unknown = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

type Providers = Map<string, ChainProvider>;

function ref(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`;
}

function chainOf(chain: ModelRef[]): string[] {
  return chain.map((item) => ref(item.providerId, item.modelId));
}

function providerMap(defs: [string, string[], string | null][]): Providers {
  return new Map(defs.map(([id, models, runner]) => [id, { models, runnerId: runner }]));
}

const twoProviders = (): Providers =>
  providerMap([
    [pa, ['a1', 'a2'], null],
    [pb, ['b1'], null],
  ]);

interface ChainCase {
  providers: Providers;
  threadModel: string | null;
  userChain: string[];
  instanceDefault: string[];
  expected: string[];
}

const cases: [string, ChainCase][] = [
  [
    'the thread model leads, then the user chain, de-duplicated',
    {
      providers: twoProviders(),
      threadModel: ref(pa, 'a2'),
      userChain: [ref(pa, 'a1'), ref(pa, 'a2'), ref(pb, 'b1')],
      instanceDefault: [ref(pa, 'a1')],
      expected: [ref(pa, 'a2'), ref(pa, 'a1'), ref(pb, 'b1')],
    },
  ],
  [
    'a non-empty user chain wins over the instance default',
    {
      providers: twoProviders(),
      threadModel: null,
      userChain: [ref(pb, 'b1')],
      instanceDefault: [ref(pa, 'a1')],
      expected: [ref(pb, 'b1')],
    },
  ],
  [
    'an empty user chain falls back to the instance default in its own order',
    {
      providers: twoProviders(),
      threadModel: null,
      userChain: [],
      instanceDefault: [ref(pb, 'b1'), ref(pa, 'a2')],
      expected: [ref(pb, 'b1'), ref(pa, 'a2')],
    },
  ],
  [
    'a user chain whose provider is gone falls back to the instance default',
    {
      providers: twoProviders(),
      threadModel: null,
      userChain: [ref(unknown, 'a1')],
      instanceDefault: [ref(pa, 'a1')],
      expected: [ref(pa, 'a1')],
    },
  ],
  [
    'a thread model and user chain filtered to empty fall back to the instance default',
    {
      providers: twoProviders(),
      threadModel: ref(pa, 'gone'),
      userChain: [ref(pa, 'gone')],
      instanceDefault: [ref(pb, 'b1')],
      expected: [ref(pb, 'b1')],
    },
  ],
  [
    'an instance default filtered to empty falls back to the implicit chain',
    {
      providers: twoProviders(),
      threadModel: null,
      userChain: [],
      instanceDefault: [ref(pa, 'withdrawn')],
      expected: [ref(pa, 'a1'), ref(pa, 'a2'), ref(pb, 'b1')],
    },
  ],
  [
    'the implicit chain walks providers in order and models in stored order',
    {
      providers: providerMap([
        [pa, ['a1', 'a2'], null],
        [pb, ['b1', 'b2'], null],
      ]),
      threadModel: null,
      userChain: [],
      instanceDefault: [],
      expected: [ref(pa, 'a1'), ref(pa, 'a2'), ref(pb, 'b1'), ref(pb, 'b2')],
    },
  ],
  [
    'the implicit chain excludes runner providers',
    {
      providers: providerMap([
        [pr, ['r1'], 'runner-1'],
        [pa, ['a1'], null],
        [pb, ['b1'], 'runner-2'],
      ]),
      threadModel: null,
      userChain: [],
      instanceDefault: [],
      expected: [ref(pa, 'a1')],
    },
  ],
  [
    'an explicit instance default may name a runner provider model',
    {
      providers: providerMap([
        [pa, ['a1'], null],
        [pr, ['r1'], 'runner-1'],
      ]),
      threadModel: null,
      userChain: [],
      instanceDefault: [ref(pr, 'r1')],
      expected: [ref(pr, 'r1')],
    },
  ],
  [
    'the implicit chain is capped at five entries',
    {
      providers: providerMap([
        [pa, ['a1', 'a2', 'a3'], null],
        [pb, ['b1', 'b2', 'b3'], null],
      ]),
      threadModel: null,
      userChain: [],
      instanceDefault: [],
      expected: [ref(pa, 'a1'), ref(pa, 'a2'), ref(pa, 'a3'), ref(pb, 'b1'), ref(pb, 'b2')],
    },
  ],
  [
    'a malformed instance default entry is filtered out',
    {
      providers: twoProviders(),
      threadModel: null,
      userChain: [],
      instanceDefault: ['provider-a1'],
      expected: [ref(pa, 'a1'), ref(pa, 'a2'), ref(pb, 'b1')],
    },
  ],
  [
    'only runner providers resolve to an empty chain',
    {
      providers: providerMap([[pr, ['r1'], 'runner-1']]),
      threadModel: null,
      userChain: [],
      instanceDefault: [],
      expected: [],
    },
  ],
  [
    'no providers at all resolve to an empty chain',
    {
      providers: new Map<string, ChainProvider>(),
      threadModel: ref(pa, 'a1'),
      userChain: [ref(pb, 'b1')],
      instanceDefault: [ref(pa, 'a2')],
      expected: [],
    },
  ],
];

for (const [name, tc] of cases) {
  test(name, () => {
    expect(chainOf(resolveChain(tc.threadModel, tc.userChain, tc.instanceDefault, tc.providers))).toEqual(tc.expected);
  });
}
