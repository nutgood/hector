import { expect, test } from 'bun:test';
import type { Pursuit, Runner } from '@hector/protocol';
import {
  canStop,
  compactNumber,
  durationText,
  groupedNumber,
  groupPursuits,
  noticedLine,
  type PursuitTone,
  pursuitSettingsSummary,
  runnerName,
  statusLine,
  statusTone,
  tokensText,
  usageDetail,
  usageTotals,
} from './pursuit-format';

const now = new Date('2026-12-08T15:00:00.000Z');
const sandboxId = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const laptopId = '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';

const runners: Pick<Runner, 'id' | 'kind' | 'name'>[] = [
  { id: sandboxId, kind: 'sandbox', name: 'pursuit-sandbox' },
  { id: laptopId, kind: 'personal', name: 'leca-mbp' },
];

function pursuit(patch: Partial<Pursuit>): Pursuit {
  return {
    id: '5b1d2c3e-4f50-4a61-8b72-93a4b5c6d7e8',
    title: 'Compare heat pumps',
    goal: 'Find two cold-climate heat pumps',
    why: 'you asked about heating costs twice',
    status: 'queued',
    parentId: null,
    depth: 0,
    threadId: null,
    runnerId: null,
    model: null,
    steps: 0,
    usage: { inputTokens: 0, outputTokens: 0 },
    deliverableItemId: null,
    stopRequestedAt: null,
    createdAt: '2026-12-08T14:00:00.000Z',
    startedAt: null,
    finishedAt: null,
    error: null,
    ...patch,
  };
}

const durations: Record<string, [number, string]> = {
  'under a minute': [42_000, '<1 min'],
  minutes: [6 * 60_000 + 30_000, '6 min'],
  'whole hours': [2 * 3_600_000, '2 h'],
  'hours and minutes': [3_600_000 + 5 * 60_000, '1 h 5 min'],
  negative: [-5_000, '<1 min'],
};

for (const [name, [ms, expected]] of Object.entries(durations)) {
  test(`durationText · ${name}`, () => {
    expect(durationText(ms)).toBe(expected);
  });
}

const lines: Record<string, [Partial<Pursuit>, string]> = {
  queued: [{ status: 'queued' }, 'queued'],
  'running in a sandbox': [
    { status: 'running', steps: 14, startedAt: '2026-12-08T14:54:00.000Z', runnerId: sandboxId },
    'running · 14 steps · 6 min · sandbox',
  ],
  'running on a personal runner': [
    { status: 'running', steps: 1, startedAt: '2026-12-08T14:59:30.000Z', runnerId: laptopId },
    'running · 1 step · <1 min · leca-mbp',
  ],
  'running before a runner is bound': [
    { status: 'running', steps: 0, startedAt: '2026-12-08T14:59:00.000Z' },
    'running · 0 steps · 1 min',
  ],
  'stop requested': [
    {
      status: 'running',
      steps: 9,
      startedAt: '2026-12-08T14:50:00.000Z',
      runnerId: sandboxId,
      stopRequestedAt: '2026-12-08T14:59:00.000Z',
    },
    'stopping · 9 steps · 10 min · sandbox',
  ],
  done: [
    {
      status: 'done',
      steps: 41,
      startedAt: '2026-12-08T12:00:00.000Z',
      finishedAt: '2026-12-08T12:22:00.000Z',
      runnerId: sandboxId,
    },
    'done · 41 steps · 22 min',
  ],
  'stopped while queued': [{ status: 'stopped', finishedAt: '2026-12-08T14:10:00.000Z' }, 'stopped'],
  'failed after starting': [
    { status: 'failed', steps: 3, startedAt: '2026-12-08T13:00:00.000Z', finishedAt: '2026-12-08T13:02:00.000Z' },
    'failed · 3 steps · 2 min',
  ],
};

for (const [name, [patch, expected]] of Object.entries(lines)) {
  test(`statusLine · ${name}`, () => {
    expect(statusLine(pursuit(patch), now, runners)).toBe(expected);
  });
}

test('runnerName treats unknown and sandbox runners as the sandbox', () => {
  expect(runnerName(null, runners)).toBeNull();
  expect(runnerName(sandboxId, runners)).toBe('sandbox');
  expect(runnerName('9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f', runners)).toBe('sandbox');
  expect(runnerName(laptopId, runners)).toBe('leca-mbp');
});

const tones: Record<string, [Partial<Pursuit>, PursuitTone]> = {
  running: [{ status: 'running' }, 'accent'],
  stopping: [{ status: 'running', stopRequestedAt: '2026-12-08T14:59:00.000Z' }, 'ink3'],
  done: [{ status: 'done' }, 'success'],
  failed: [{ status: 'failed' }, 'danger'],
  stopped: [{ status: 'stopped' }, 'ink3'],
};

for (const [name, [patch, expected]] of Object.entries(tones)) {
  test(`statusTone · ${name}`, () => {
    expect(statusTone(pursuit(patch))).toBe(expected);
  });
}

test('noticedLine prefixes the why once', () => {
  expect(noticedLine(' you asked about heating costs twice ')).toBe('Noticed you asked about heating costs twice');
  expect(noticedLine('Noticed the garden plan stalled')).toBe('Noticed the garden plan stalled');
  expect(noticedLine('noticed: tickets go on sale Friday')).toBe('noticed: tickets go on sale Friday');
});

test('canStop allows queued and running pursuits without a pending stop', () => {
  expect(canStop(pursuit({ status: 'queued' }))).toBe(true);
  expect(canStop(pursuit({ status: 'running' }))).toBe(true);
  expect(canStop(pursuit({ status: 'running', stopRequestedAt: '2026-12-08T14:59:00.000Z' }))).toBe(false);
  expect(canStop(pursuit({ status: 'done' }))).toBe(false);
});

test('groupPursuits splits by status and puts the next queued first', () => {
  const later = pursuit({ id: 'b', status: 'queued', createdAt: '2026-12-08T14:30:00.000Z' });
  const earlier = pursuit({ id: 'a', status: 'queued', createdAt: '2026-12-08T14:00:00.000Z' });
  const running = pursuit({ id: 'r', status: 'running' });
  const failed = pursuit({ id: 'f', status: 'failed' });
  const done = pursuit({ id: 'd', status: 'done' });
  const groups = groupPursuits([later, running, failed, earlier, done]);
  expect(groups.running.map((entry) => entry.id)).toEqual(['r']);
  expect(groups.queued.map((entry) => entry.id)).toEqual(['a', 'b']);
  expect(groups.done.map((entry) => entry.id)).toEqual(['f', 'd']);
});

const compact: Record<string, [number, string]> = {
  small: [940, '940'],
  thousands: [15_400, '15.4k'],
  'round thousands': [2_000, '2k'],
  'hundreds of thousands': [412_600, '413k'],
  millions: [1_250_000, '1.3M'],
};

for (const [name, [value, expected]] of Object.entries(compact)) {
  test(`compactNumber · ${name}`, () => {
    expect(compactNumber(value)).toBe(expected);
  });
}

test('usage text', () => {
  const usage = { inputTokens: 12_034, outputTokens: 3_400 };
  expect(groupedNumber(1_234_567)).toBe('1,234,567');
  expect(tokensText(usage)).toBe('15.4k tok');
  expect(usageDetail(usage)).toBe('12,034 in · 3,400 out');
  expect(
    usageTotals([
      { steps: 41, usage },
      { steps: 1, usage: { inputTokens: 600, outputTokens: 0 } },
    ]),
  ).toBe('2 pursuits · 42 steps · 16k tokens');
  expect(usageTotals([])).toBe('0 pursuits · 0 steps · 0 tokens');
});

test('pursuitSettingsSummary', () => {
  expect(pursuitSettingsSummary({ enabled: true, perDay: 3 })).toBe('on · 3 a day');
  expect(pursuitSettingsSummary({ enabled: false, perDay: 3 })).toBe('off');
});
