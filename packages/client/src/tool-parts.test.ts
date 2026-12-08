import { describe, expect, test } from 'bun:test';
import type { MessagePart, StreamEvent } from '@hector/protocol';
import {
  appendStreamEvent,
  awaitingNextStep,
  hasToolCalls,
  prettyJson,
  segmentsOf,
  summarizeTool,
  type ToolSummary,
  toolErrorText,
} from './tool-parts';

const writeCall: MessagePart = {
  type: 'tool-call',
  id: 'call-1',
  name: 'memory_write',
  input: { scope: 'personal', path: 'preferences.md', content: '- tea', mode: 'append' },
};

const writeResult: MessagePart = {
  type: 'tool-result',
  id: 'call-1',
  name: 'memory_write',
  output: { version: 4 },
  isError: false,
};

test('appendStreamEvent replays a streamed turn into parts', () => {
  const events: StreamEvent[] = [
    { type: 'start', model: 'p/m' },
    { type: 'delta', text: 'Saving' },
    { type: 'delta', text: ' that.' },
    { type: 'tool-call', id: 'call-1', name: 'memory_write', input: {} },
    { type: 'tool-result', id: 'call-1', name: 'memory_write', output: { version: 1 }, isError: false },
    { type: 'delta', text: 'Done.' },
    { type: 'finish', model: 'p/m', usage: { inputTokens: 1, outputTokens: 1 } },
  ];

  const parts = events.reduce<MessagePart[]>(appendStreamEvent, []);

  expect(parts.map((part) => part.type)).toEqual(['text', 'tool-call', 'tool-result', 'text']);
  expect(parts[0]).toEqual({ type: 'text', text: 'Saving that.' });
});

test('segmentsOf pairs each call with its result and drops blank text', () => {
  const segments = segmentsOf([{ type: 'text', text: '  ' }, writeCall, writeResult, { type: 'text', text: 'Noted.' }]);

  expect(segments.map((segment) => segment.kind)).toEqual(['tool', 'text']);
  const tool = segments[0];
  expect(tool?.kind === 'tool' ? tool.result : null).toEqual(writeResult as never);
});

test('segmentsOf leaves a pending call without a result', () => {
  const segments = segmentsOf([writeCall]);

  expect(segments[0]?.kind === 'tool' ? segments[0].result : 'missing').toBeNull();
});

test('hasToolCalls detects tool calls', () => {
  expect(hasToolCalls([writeCall])).toBe(true);
  expect(hasToolCalls([{ type: 'text', text: 'hi' }])).toBe(false);
});

describe('summarizeTool', () => {
  const ok = (name: string, output: unknown) => ({
    type: 'tool-result' as const,
    id: 'x',
    name,
    output,
    isError: false,
  });
  const cases: Record<string, [string, unknown, ReturnType<typeof ok> | null, ToolSummary]> = {
    'memory_write shows the file and version': [
      'memory_write',
      { scope: 'personal', path: 'preferences.md', content: 'x', mode: 'replace' },
      ok('memory_write', { version: 4 }),
      { subject: 'personal/preferences.md', outcome: 'v4' },
    ],
    'memory_write errors have no version': [
      'memory_write',
      { scope: 'household', path: 'about.md', content: 'x', mode: 'append' },
      { type: 'tool-result', id: 'x', name: 'memory_write', output: { error: 'too large' }, isError: true },
      { subject: 'household/about.md', outcome: null },
    ],
    'memory_write pending has no outcome': [
      'memory_write',
      { scope: 'personal', path: 'about.md', content: 'x', mode: 'replace' },
      null,
      { subject: 'personal/about.md', outcome: null },
    ],
    'memory_read shows the version': [
      'memory_read',
      { scope: 'personal', path: 'people.md' },
      ok('memory_read', { content: '', version: 7 }),
      { subject: 'personal/people.md', outcome: 'v7' },
    ],
    'memory_search counts results': [
      'memory_search',
      { query: 'garden beds' },
      ok('memory_search', [{}, {}]),
      { subject: '“garden beds”', outcome: '2 results' },
    ],
    'memory_list counts files': [
      'memory_list',
      {},
      ok('memory_list', [{}]),
      { subject: 'all scopes', outcome: '1 file' },
    ],
    'fs_read shows the path': ['fs_read', { path: '/srv/notes.md' }, null, { subject: '/srv/notes.md', outcome: null }],
    'fs_write shows the path and mode': [
      'fs_write',
      { path: 'todo.md', content: 'x', mode: 'append' },
      ok('fs_write', {}),
      { subject: 'todo.md', outcome: 'append' },
    ],
    'fs_list counts entries': [
      'fs_list',
      { path: '/srv' },
      ok('fs_list', { entries: [{}, {}, {}] }),
      { subject: '/srv', outcome: '3 entries' },
    ],
    'shell_run shows the command and exit code': [
      'shell_run',
      { command: 'df -h' },
      ok('shell_run', { exitCode: 0, stdout: '', stderr: '' }),
      { subject: '$ df -h', outcome: 'exit 0' },
    ],
    'web_search counts results': [
      'web_search',
      { query: 'restic prune' },
      ok('web_search', { results: [{}, {}] }),
      { subject: '“restic prune”', outcome: '2 results' },
    ],
    'web_fetch shows the url': [
      'web_fetch',
      { url: 'https://example.com/a' },
      null,
      { subject: 'https://example.com/a', outcome: null },
    ],
    'other tools summarize the input': [
      'calendar_lookup',
      { url: 'https://example.com/a', depth: 2, flags: ['x'] },
      null,
      { subject: 'https://example.com/a · 2', outcome: null },
    ],
    'other tools without input': ['clock', {}, null, { subject: null, outcome: null }],
  };
  for (const [name, [tool, input, result, expected]] of Object.entries(cases)) {
    test(name, () => expect(summarizeTool(tool, input, result)).toEqual(expected));
  }

  test('long input is clipped', () => {
    const summary = summarizeTool('notes_lookup', { query: 'a'.repeat(100) }, null);
    expect(summary.subject?.length).toBe(64);
    expect(summary.subject?.endsWith('…')).toBe(true);
  });
});

test('toolErrorText reads the error message', () => {
  expect(
    toolErrorText({ type: 'tool-result', id: 'x', name: 'n', output: { error: 'not_found' }, isError: true }),
  ).toBe('not_found');
  expect(toolErrorText({ type: 'tool-result', id: 'x', name: 'n', output: {}, isError: false })).toBeNull();
  expect(toolErrorText(null)).toBeNull();
});

test('prettyJson indents objects and passes strings through', () => {
  expect(prettyJson({ a: 1 })).toBe('{\n  "a": 1\n}');
  expect(prettyJson('{"truncated')).toBe('{"truncated');
  expect(prettyJson(undefined)).toBe('null');
});

test('awaitingNextStep ignores blank text after a tool result', () => {
  expect(awaitingNextStep([writeCall, writeResult, { type: 'text', text: '' }])).toBe(true);
  expect(awaitingNextStep([writeCall, writeResult, { type: 'text', text: 'Done.' }])).toBe(false);
  expect(awaitingNextStep([writeCall])).toBe(false);
});
