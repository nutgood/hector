import { expect, test } from 'bun:test';
import type { Runner } from '@hector/protocol';
import {
  lastSeenText,
  platformText,
  runnerBindingLabel,
  runnerDisplayName,
  runnerPickerEntries,
  runnerSummary,
  SANDBOX_PICKER_ID,
  sortRunners,
} from './runner-format';

const now = new Date('2026-12-07T14:00:00.000Z');

const seenCases: Record<string, [boolean, string | null, string]> = {
  online: [true, '2026-12-01T00:00:00.000Z', 'connected now'],
  never: [false, null, 'never connected'],
  'seconds ago': [false, '2026-12-07T13:59:30.000Z', 'seen just now'],
  'minutes ago': [false, '2026-12-07T13:48:00.000Z', 'seen 12 min ago'],
  'hours ago': [false, '2026-12-07T09:00:00.000Z', 'seen 5 h ago'],
  'days ago': [false, '2026-12-04T13:00:00.000Z', 'seen 3 d ago'],
};

for (const [name, [online, lastSeenAt, expected]] of Object.entries(seenCases)) {
  test(`lastSeenText ${name}`, () => {
    expect(lastSeenText({ online, lastSeenAt }, now)).toBe(expected);
  });
}

test('runnerSummary counts paired and online runners', () => {
  expect(runnerSummary([])).toBe('none paired');
  expect(runnerSummary([{ online: true }, { online: false }])).toBe('2 paired · 1 online');
});

test('platformText hides an unknown version', () => {
  expect(platformText({ platform: 'linux-x64', version: '0.3.0' })).toBe('linux-x64 · v0.3.0');
  expect(platformText({ platform: 'darwin-x64', version: '' })).toBe('darwin-x64');
});

test('sortRunners lists online runners first, then by name', () => {
  const sorted = sortRunners([
    { name: 'nas', online: false },
    { name: 'work', online: true },
    { name: 'mac', online: true },
  ]);
  expect(sorted.map((runner) => runner.name)).toEqual(['mac', 'work', 'nas']);
});

const owner = '5a8d2c1e-7b3f-4e9a-a1d2-3c4b5e6f7a80';
const stamp = '2026-12-07T10:00:00.000Z';

function makeRunner(id: string, kind: 'personal' | 'sandbox', name: string, online: boolean): Runner {
  return {
    id,
    ownerId: owner,
    name,
    kind,
    platform: 'linux-x64',
    version: '0.3.0',
    capabilities: [],
    allowedDirs: [],
    sharedWithHousehold: false,
    lastSeenAt: stamp,
    createdAt: stamp,
    online,
  };
}

const work = makeRunner('7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01', 'personal', 'work', true);
const nas = makeRunner('8d1e5f7b-46b2-4c9f-8e70-1a6b3d2e0f12', 'personal', 'nas', false);
const ownSandbox = makeRunner('9e2f6a8c-57c3-4daf-9f81-2b7c4e3f1a23', 'sandbox', 'sandbox-9e2f', true);
const otherSandbox = makeRunner('af3a7b9d-68d4-4eb0-8a92-3c8d5f4a2b34', 'sandbox', 'sandbox-af3a', true);
const integrationRunner = makeRunner('b04b8cae-79e5-4fc1-9ba3-4d9e6a5b3c45', 'sandbox', 'integration', true);

interface PickerCase {
  runners: Runner[];
  boundRunnerId: string | null;
  selection: string | null;
  sandboxEnabled: boolean;
  expect: { value: string; selected: boolean; online: boolean | null }[];
}

const pickerCases: Record<string, PickerCase> = {
  'hides the sandbox entry when sandbox is off': {
    runners: [work, ownSandbox],
    boundRunnerId: null,
    selection: null,
    sandboxEnabled: false,
    expect: [{ value: work.id, selected: false, online: true }],
  },
  'offers an unselected sandbox with no runner state': {
    runners: [],
    boundRunnerId: null,
    selection: null,
    sandboxEnabled: true,
    expect: [{ value: SANDBOX_PICKER_ID, selected: false, online: null }],
  },
  'hides sandbox runners bound to other threads and integration runners': {
    runners: [work, otherSandbox, integrationRunner],
    boundRunnerId: null,
    selection: null,
    sandboxEnabled: true,
    expect: [
      { value: SANDBOX_PICKER_ID, selected: false, online: null },
      { value: work.id, selected: false, online: true },
    ],
  },
  'the thread own sandbox runner becomes the selected entry with its online state': {
    runners: [work, nas, ownSandbox, otherSandbox],
    boundRunnerId: ownSandbox.id,
    selection: ownSandbox.id,
    sandboxEnabled: true,
    expect: [
      { value: SANDBOX_PICKER_ID, selected: true, online: true },
      { value: work.id, selected: false, online: true },
      { value: nas.id, selected: false, online: false },
    ],
  },
  'an offline own sandbox runner carries offline': {
    runners: [{ ...ownSandbox, online: false }],
    boundRunnerId: ownSandbox.id,
    selection: ownSandbox.id,
    sandboxEnabled: true,
    expect: [{ value: SANDBOX_PICKER_ID, selected: true, online: false }],
  },
  'a draft sandbox selection marks the sandbox entry chosen': {
    runners: [work],
    boundRunnerId: SANDBOX_PICKER_ID,
    selection: SANDBOX_PICKER_ID,
    sandboxEnabled: true,
    expect: [
      { value: SANDBOX_PICKER_ID, selected: true, online: null },
      { value: work.id, selected: false, online: true },
    ],
  },
  'picking another runner unselects the sandbox': {
    runners: [work, ownSandbox],
    boundRunnerId: ownSandbox.id,
    selection: work.id,
    sandboxEnabled: true,
    expect: [
      { value: SANDBOX_PICKER_ID, selected: false, online: true },
      { value: work.id, selected: true, online: true },
    ],
  },
};

for (const [name, tc] of Object.entries(pickerCases)) {
  test(`runnerPickerEntries ${name}`, () => {
    const entries = runnerPickerEntries(tc);
    expect(entries.map((entry) => ({ value: entry.value, selected: entry.selected, online: entry.online }))).toEqual(
      tc.expect,
    );
  });
}

test('runnerPickerEntries keeps the personal and own sandbox runner objects', () => {
  const entries = runnerPickerEntries({
    runners: [work, ownSandbox],
    boundRunnerId: ownSandbox.id,
    selection: ownSandbox.id,
    sandboxEnabled: true,
  });
  expect(entries[0]?.runner).toBe(ownSandbox);
  expect(entries[1]?.runner).toBe(work);
});

test('runnerPickerEntries hides the own sandbox when sandbox is disabled', () => {
  const entries = runnerPickerEntries({
    runners: [work, ownSandbox],
    boundRunnerId: ownSandbox.id,
    selection: ownSandbox.id,
    sandboxEnabled: false,
  });
  expect(entries.map((entry) => entry.value)).toEqual([work.id]);
});

const bindingLabelCases: Record<string, [Runner[], string | null, string]> = {
  none: [[], null, 'No runner'],
  draft: [[], SANDBOX_PICKER_ID, 'Sandbox'],
  personal: [[work], work.id, 'work'],
  ownSandbox: [[ownSandbox], ownSandbox.id, 'Sandbox'],
  unknown: [[work], otherSandbox.id, 'Unknown runner'],
};

for (const [name, [runners, runnerId, expected]] of Object.entries(bindingLabelCases)) {
  test(`runnerBindingLabel ${name}`, () => {
    expect(runnerBindingLabel(runners, runnerId)).toBe(expected);
  });
}

test('runnerDisplayName labels sandbox runners Sandbox', () => {
  expect(runnerDisplayName(ownSandbox)).toBe('Sandbox');
  expect(runnerDisplayName(work)).toBe('work');
});
