import { describe, expect, test } from 'bun:test';
import type { Model, Thread } from '@hector/protocol';
import { ApiError } from './api';
import {
  dateTime,
  errorText,
  fileSize,
  greeting,
  groupThreads,
  messageTime,
  modelLabel,
  ordinal,
  relativeAge,
  type ThreadGroupKey,
  threadGroup,
  threadTime,
  timeAgo,
} from './format';

const now = new Date(2026, 11, 8, 19, 30);

function at(day: number, hour = 14, minute = 2): string {
  return new Date(2026, 11, day, hour, minute).toISOString();
}

function thread(id: string, updatedAt: string): Thread {
  return { id, title: id, model: null, createdAt: updatedAt, updatedAt };
}

describe('messageTime', () => {
  const now = new Date(2026, 11, 8, 15, 0);
  const cases: Record<string, [Date, string]> = {
    today: [new Date(2026, 11, 8, 9, 5), '09:05'],
    yesterday: [new Date(2026, 11, 7, 22, 40), 'yesterday at 22:40'],
    older: [new Date(2026, 11, 3, 8, 0), 'Dec 3 08:00'],
  };
  for (const [name, [at, expected]] of Object.entries(cases)) {
    test(name, () => expect(messageTime(at.toISOString(), now)).toBe(expected));
  }
});

describe('threadTime', () => {
  const cases: Record<string, [string, string]> = {
    'today shows the clock': [at(8, 9, 5), '09:05'],
    'yesterday shows the weekday': [at(7), 'Mon'],
    'six days ago shows the weekday': [at(2), 'Wed'],
    'a week ago shows the date': [at(1), 'Dec 1'],
  };
  for (const [name, [iso, expected]] of Object.entries(cases)) {
    test(name, () => expect(threadTime(iso, now)).toBe(expected));
  }
});

describe('threadGroup', () => {
  const cases: Record<string, [string, ThreadGroupKey]> = {
    today: [at(8, 0, 1), 'today'],
    yesterday: [at(7, 23, 59), 'yesterday'],
    week: [at(1), 'week'],
    older: [new Date(2026, 10, 20).toISOString(), 'older'],
  };
  for (const [name, [iso, expected]] of Object.entries(cases)) {
    test(name, () => expect(threadGroup(iso, now)).toBe(expected));
  }
});

test('groupThreads orders by recency and groups consecutive buckets', () => {
  const groups = groupThreads([thread('old', at(1)), thread('new', at(8)), thread('mid', at(7))], now);
  expect(groups.map((group) => [group.label, group.threads.map((item) => item.id)])).toEqual([
    ['Today', ['new']],
    ['Yesterday', ['mid']],
    ['Previous 7 days', ['old']],
  ]);
});

describe('greeting', () => {
  const cases: Record<string, [Date, string | null, string]> = {
    morning: [new Date(2026, 11, 8, 8), 'Ada Lovelace', 'Good morning, Ada.'],
    afternoon: [new Date(2026, 11, 8, 13), 'Ada', 'Good afternoon, Ada.'],
    evening: [new Date(2026, 11, 8, 21), 'Ada', 'Good evening, Ada.'],
    'no name': [new Date(2026, 11, 8, 21), null, 'Good evening.'],
  };
  for (const [name, [date, who, expected]] of Object.entries(cases)) {
    test(name, () => expect(greeting(date, who)).toBe(expected));
  }
});

describe('fileSize', () => {
  const cases: Record<string, [number, string]> = {
    bytes: [512, '512 B'],
    kilobytes: [24_576, '24 KB'],
    megabytes: [3_250_000, '3.1 MB'],
  };
  for (const [name, [bytes, expected]] of Object.entries(cases)) {
    test(name, () => expect(fileSize(bytes)).toBe(expected));
  }
});

describe('modelLabel', () => {
  const models: Model[] = [
    { id: '7b1c2d4e-0000-4000-8000-000000000000/qwen3.8-flash', providerName: 'Local omlx', modelId: 'qwen3.8-flash' },
  ];
  test('known model uses the provider name', () => {
    expect(modelLabel('7b1c2d4e-0000-4000-8000-000000000000/qwen3.8-flash', models)).toEqual({
      model: 'qwen3.8-flash',
      provider: 'local omlx',
    });
  });
  test('unknown model falls back to the model part', () => {
    expect(modelLabel('9b1c2d4e-0000-4000-8000-000000000000/gpt-x', models)).toEqual({
      model: 'gpt-x',
      provider: null,
    });
  });
});

test('errorText puts the message before the code', () => {
  expect(errorText(new ApiError(404, 'not_found', 'Thread not found'))).toBe('Thread not found · not_found');
  expect(errorText(new Error('boom'))).toBe('Something went wrong · client_error');
});

test('ordinal pads to two digits', () => {
  expect([ordinal(0), ordinal(9)]).toEqual(['01', '10']);
});

describe('relativeAge', () => {
  const cases: Record<string, [string, string]> = {
    'under a minute': [new Date(2026, 11, 8, 19, 29, 31).toISOString(), 'now'],
    minutes: [at(8, 19, 12), '18m'],
    hours: [at(8, 17, 2), '2h'],
    days: [at(5, 18, 0), '3d'],
    'over a week shows the date': [at(1), 'Dec 1'],
  };
  for (const [name, [iso, expected]] of Object.entries(cases)) {
    test(name, () => expect(relativeAge(iso, now)).toBe(expected));
  }
});

test('dateTime shows the month, day and clock', () => {
  expect(dateTime(at(8, 14, 2))).toBe('Dec 8 14:02');
});

test('timeAgo reads naturally for recent and older times', () => {
  const now = new Date('2026-12-08T12:00:00.000Z');
  expect(timeAgo('2026-12-08T11:59:40.000Z', now)).toBe('just now');
  expect(timeAgo('2026-12-08T10:00:00.000Z', now)).toBe('2h ago');
  expect(timeAgo('2026-11-01T10:00:00.000Z', now)).toBe('on Nov 1');
});
