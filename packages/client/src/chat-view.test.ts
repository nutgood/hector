import { describe, expect, test } from 'bun:test';
import type { Approval, MessagePart, Model, Thread } from '@hector/protocol';
import {
  approvalViewOf,
  composerKeyAction,
  cwdProblem,
  filterModels,
  filterThreads,
  groupModelsByProvider,
  optimisticUserMessage,
  providerMonogram,
  splitMaxStepsNote,
  toolVerb,
  transcriptBlocks,
} from './chat-view';
import { segmentsOf } from './tool-parts';

const NOTE = 'Stopped after 8 tool steps. Say "continue" to keep going.';

function thread(title: string): Thread {
  const at = '2026-12-08T10:00:00.000Z';
  return { id: title, title, model: null, createdAt: at, updatedAt: at };
}

function model(providerName: string, modelId: string): Model {
  return { id: `${providerName}/${modelId}`, providerName, modelId };
}

describe('optimisticUserMessage', () => {
  test('wraps the draft as a complete user message', () => {
    const message = optimisticUserMessage('hi', [], '2026-12-08T10:00:00.000Z');
    expect(message.role).toBe('user');
    expect(message.parts).toEqual([{ type: 'text', text: 'hi' }]);
    expect(message.createdAt).toBe('2026-12-08T10:00:00.000Z');
  });
});

describe('approvalViewOf', () => {
  test('keeps decision fields and drops the call binding', () => {
    const approval: Approval = {
      id: '00000000-0000-4000-8000-000000000001',
      threadId: '00000000-0000-4000-8000-000000000002',
      messageId: '00000000-0000-4000-8000-000000000003',
      kind: 'tool',
      reason: null,
      tool: 'shell_run',
      input: { command: 'ls' },
      payload: null,
      runnerId: null,
      tier: 4,
      tainted: false,
      status: 'approved',
      createdAt: '2026-12-08T10:00:00.000Z',
      decidedAt: '2026-12-08T10:01:00.000Z',
    };
    const view = approvalViewOf(approval);
    expect(view.status).toBe('approved');
    expect(view.callId).toBeNull();
    expect(view.runner).toBeNull();
    expect(view.threadId).toBe(approval.threadId);
  });
});

describe('cwdProblem', () => {
  const cases: Record<string, [string, string | null]> = {
    'empty is fine': ['', null],
    'absolute is fine': ['/home/me', null],
    'relative is refused': ['src', 'Use an absolute path, starting with /.'],
  };
  for (const [name, [cwd, expected]] of Object.entries(cases)) {
    test(name, () => expect(cwdProblem(cwd)).toBe(expected));
  }
});

describe('filterThreads', () => {
  const threads = [thread('Dinner plans'), thread('Café list'), thread('School note')];
  const cases: Record<string, [string, string[]]> = {
    'empty query keeps all': ['', ['Dinner plans', 'Café list', 'School note']],
    'case and accents are ignored': ['CAFE', ['Café list']],
    'every term must match': ['plans dinner', ['Dinner plans']],
    'no match is empty': ['zebra', []],
  };
  for (const [name, [query, expected]] of Object.entries(cases)) {
    test(name, () => expect(filterThreads(threads, query).map((item) => item.title)).toEqual(expected));
  }
});

describe('models', () => {
  const models = [model('OpenAI', 'gpt-5'), model('Local', 'qwen3'), model('OpenAI', 'gpt-5-mini')];

  test('groups by provider in first-seen order', () => {
    expect(groupModelsByProvider(models).map((group) => [group.provider, group.models.length])).toEqual([
      ['OpenAI', 2],
      ['Local', 1],
    ]);
  });

  test('filters on model and provider names', () => {
    expect(filterModels(models, 'mini').map((item) => item.modelId)).toEqual(['gpt-5-mini']);
    expect(filterModels(models, 'local').map((item) => item.modelId)).toEqual(['qwen3']);
  });

  const monograms: Record<string, [string, string]> = {
    'one word takes two letters': ['OpenAI', 'OP'],
    'two words take initials': ['Local inference', 'LI'],
    'punctuation splits words': ['my-mac', 'MM'],
  };
  for (const [name, [input, expected]] of Object.entries(monograms)) {
    test(name, () => expect(providerMonogram(input)).toBe(expected));
  }
});

describe('splitMaxStepsNote', () => {
  test('splits the trailing note', () => {
    expect(splitMaxStepsNote(`Partial answer.${NOTE}`)).toEqual({ text: 'Partial answer.', note: NOTE });
  });

  test('leaves other text alone', () => {
    expect(splitMaxStepsNote('All done.')).toEqual({ text: 'All done.', note: null });
  });
});

describe('transcriptBlocks', () => {
  const parts: MessagePart[] = [
    { type: 'text', text: 'Looking.' },
    { type: 'tool-call', id: 'a', name: 'fs_read', input: { path: '/a' } },
    { type: 'tool-result', id: 'a', name: 'fs_read', output: 'x', isError: false },
    { type: 'tool-call', id: 'b', name: 'fs_list', input: { path: '/' } },
    { type: 'tool-call', id: 'c', name: 'shell_run', input: { command: 'ls' } },
    { type: 'text', text: NOTE },
  ];

  test('groups plain tools, isolates own-block calls and splits the note', () => {
    const blocks = transcriptBlocks(segmentsOf(parts), (segment) => segment.call.name === 'shell_run');
    expect(blocks.map((block) => block.kind)).toEqual(['text', 'tools', 'call', 'note']);
    const tools = blocks[1];
    expect(tools?.kind === 'tools' ? tools.segments.map((segment) => segment.call.id) : []).toEqual(['a', 'b']);
  });
});

describe('composerKeyAction', () => {
  const base = { key: 'Enter', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false };
  const cases: Record<string, [Partial<typeof base>, ReturnType<typeof composerKeyAction>]> = {
    'enter sends': [{}, 'send'],
    'mod enter sends': [{ metaKey: true }, 'send'],
    'shift enter adds a line': [{ shiftKey: true }, 'newline'],
    'enter while composing is ignored': [{ isComposing: true }, null],
    'other keys are ignored': [{ key: 'a' }, null],
  };
  for (const [name, [patch, expected]] of Object.entries(cases)) {
    test(name, () => expect(composerKeyAction({ ...base, ...patch })).toBe(expected));
  }
});

describe('toolVerb', () => {
  const cases: Record<string, [string, boolean, ReturnType<typeof toolVerb>]> = {
    'finished shell': ['shell_run', false, { kind: 'terminal', verb: 'Ran' }],
    'running read': ['fs_read', true, { kind: 'read', verb: 'Reading' }],
    'unknown browser tool': ['browser_hover', false, { kind: 'browser', verb: 'Called browser_hover' }],
    'mcp tool': ['github__list_issues', true, { kind: 'tool', verb: 'Calling github__list_issues' }],
  };
  for (const [name, [tool, running, expected]] of Object.entries(cases)) {
    test(name, () => expect(toolVerb(tool, running)).toEqual(expected));
  }
});
