import { expect, test } from 'bun:test';
import type { Approval, Message, MessagePart } from '@hector/protocol';
import {
  type ApprovalView,
  applyLiveEvent,
  approvalInputText,
  approvalViews,
  EMPTY_LIVE,
  exitCodeOf,
  hostOf,
  shellChunks,
  terminalLines,
  upsertApproval,
  webSources,
} from './live-tools';

const approvalId = '3f1c2b4a-6d5e-4f70-8a9b-0c1d2e3f4a50';
const runner = { id: '7c0d4e6a-35a1-4b8e-9b6f-0f5a2c1d9e01', name: 'mac-mini', kind: 'personal' as const };
const now = '2026-12-07T14:02:00.000Z';

const shellCall: MessagePart = { type: 'tool-call', id: 'call_1', name: 'shell_run', input: { command: 'df -h' } };

test('tool-output chunks accumulate per call', () => {
  let live = applyLiveEvent(EMPTY_LIVE, [], { type: 'tool-output', id: 'call_1', stream: 'stdout', data: 'a\n' }, now);
  live = applyLiveEvent(live, [], { type: 'tool-output', id: 'call_1', stream: 'stderr', data: 'b\n' }, now);
  expect(live.outputs.call_1).toEqual([
    { stream: 'stdout', data: 'a\n' },
    { stream: 'stderr', data: 'b\n' },
  ]);
});

test('approval-request binds to the open call with the same tool', () => {
  const parts: MessagePart[] = [
    { type: 'tool-call', id: 'call_0', name: 'shell_run', input: { command: 'ls' } },
    { type: 'tool-result', id: 'call_0', name: 'shell_run', output: {}, isError: false },
    shellCall,
  ];
  const live = applyLiveEvent(
    EMPTY_LIVE,
    parts,
    {
      type: 'approval-request',
      approvalId,
      kind: 'tool',
      reason: null,
      tool: 'shell_run',
      input: { command: 'df -h' },
      payload: null,
      tier: 4,
      tainted: false,
      runner,
    },
    now,
  );
  expect(live.approvals).toHaveLength(1);
  expect(live.approvals[0]).toMatchObject({ callId: 'call_1', status: 'pending', runner });
});

test('approval-resolved records the decision and time once', () => {
  const pending = applyLiveEvent(
    EMPTY_LIVE,
    [shellCall],
    {
      type: 'approval-request',
      approvalId,
      kind: 'tool',
      reason: null,
      tool: 'shell_run',
      input: {},
      payload: null,
      tier: 4,
      tainted: true,
      runner: null,
    },
    now,
  );
  const resolved = applyLiveEvent(
    pending,
    [shellCall],
    { type: 'approval-resolved', approvalId, decision: 'approved' },
    now,
  );
  const again = applyLiveEvent(
    resolved,
    [shellCall],
    { type: 'approval-resolved', approvalId, decision: 'denied' },
    '2026-12-07T15:00:00.000Z',
  );
  expect(again.approvals[0]).toMatchObject({ status: 'approved', decidedAt: now });
});

test('upsertApproval never downgrades a decided approval to pending', () => {
  const decided: ApprovalView = {
    id: approvalId,
    kind: 'tool',
    reason: null,
    tool: 'shell_run',
    input: {},
    payload: null,
    tier: 4,
    tainted: false,
    runner: null,
    status: 'approved',
    decidedAt: now,
    callId: 'call_1',
    threadId: null,
  };
  const merged = upsertApproval([decided], { ...decided, status: 'pending', decidedAt: null, callId: null });
  expect(merged[0]).toMatchObject({ status: 'approved', decidedAt: now, callId: 'call_1' });
});

test('approvalViews matches persisted approvals to calls by input regardless of key order', () => {
  const messageId = '6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c20';
  const message: Message = {
    id: messageId,
    role: 'assistant',
    content: '',
    parts: [
      { type: 'tool-call', id: 'call_a', name: 'shell_run', input: { cwd: '/srv', command: 'ls' } },
      { type: 'tool-call', id: 'call_b', name: 'shell_run', input: { command: 'df -h', cwd: '/srv' } },
    ],
    attachments: [],
    model: null,
    status: 'complete',
    error: null,
    usage: null,
    createdAt: now,
  };
  const approval: Approval = {
    id: approvalId,
    threadId: '0e6c1f3a-9a2b-4f3e-8d1c-5b7a9c2e4d10',
    messageId,
    kind: 'tool',
    reason: null,
    tool: 'shell_run',
    input: { command: 'df -h', cwd: '/srv' },
    payload: null,
    runnerId: runner.id,
    tier: 4,
    tainted: false,
    status: 'denied',
    createdAt: now,
    decidedAt: now,
  };
  const [view] = approvalViews([approval], [message], [runner]);
  expect(view).toMatchObject({ callId: 'call_b', runner, status: 'denied' });
});

const lineCases: Record<string, [Parameters<typeof terminalLines>[0], ReturnType<typeof terminalLines>]> = {
  'splits on newlines': [
    [{ stream: 'stdout', data: 'one\ntwo\n' }],
    [
      { stream: 'stdout', text: 'one' },
      { stream: 'stdout', text: 'two' },
    ],
  ],
  'joins a line split across chunks': [
    [
      { stream: 'stdout', data: 'hel' },
      { stream: 'stdout', data: 'lo\nworld' },
    ],
    [
      { stream: 'stdout', text: 'hello' },
      { stream: 'stdout', text: 'world' },
    ],
  ],
  'keeps the stream of each line': [
    [
      { stream: 'stdout', data: 'ok\n' },
      { stream: 'stderr', data: 'warn\n' },
    ],
    [
      { stream: 'stdout', text: 'ok' },
      { stream: 'stderr', text: 'warn' },
    ],
  ],
  'keeps blank lines': [
    [{ stream: 'stdout', data: 'a\n\nb\n' }],
    [
      { stream: 'stdout', text: 'a' },
      { stream: 'stdout', text: '' },
      { stream: 'stdout', text: 'b' },
    ],
  ],
};

for (const [name, [chunks, expected]] of Object.entries(lineCases)) {
  test(`terminalLines ${name}`, () => {
    expect(terminalLines(chunks)).toEqual(expected);
  });
}

test('shellChunks and exitCodeOf read a shell_run result', () => {
  const output = { exitCode: 1, stdout: 'out\n', stderr: 'boom', truncated: false };
  expect(terminalLines(shellChunks(output))).toEqual([
    { stream: 'stdout', text: 'out' },
    { stream: 'stderr', text: 'boom' },
  ]);
  expect(exitCodeOf(output)).toBe(1);
  expect(exitCodeOf({ error: 'denied by user' })).toBeNull();
});

test('webSources reads search results and fetched pages', () => {
  expect(
    webSources('web_search', {
      results: [
        { title: 'Restic docs', url: 'https://www.restic.net/docs', snippet: '' },
        { title: '', url: 'https://example.org/a' },
        { title: 'no url' },
      ],
    }),
  ).toEqual([
    { title: 'Restic docs', url: 'https://www.restic.net/docs', host: 'restic.net' },
    { title: 'example.org', url: 'https://example.org/a', host: 'example.org' },
  ]);
  expect(webSources('web_fetch', { url: 'https://a.test/x', title: 'A', text: '' })).toEqual([
    { title: 'A', url: 'https://a.test/x', host: 'a.test' },
  ]);
  expect(webSources('fs_read', {})).toEqual([]);
});

test('hostOf strips scheme, credentials and www', () => {
  expect(hostOf('https://user:pw@www.example.com:8443/path?q=1')).toBe('example.com:8443');
});

test('approvalInputText shows shell commands as a prompt line', () => {
  expect(approvalInputText('shell_run', { command: 'du -sh *', cwd: '/srv' })).toBe('$ du -sh *\n# in /srv');
  expect(approvalInputText('fs_write', { path: '/a', mode: 'append' })).toBe(
    '{\n  "path": "/a",\n  "mode": "append"\n}',
  );
});
