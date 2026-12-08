import type {
  Approval,
  ApprovalKind,
  ApprovalPayload,
  ApprovalRunner,
  ApprovalStatus,
  Message,
  MessagePart,
  StreamEvent,
} from '@hector/protocol';

export type OutputStream = 'stdout' | 'stderr';
export type OutputChunk = { stream: OutputStream; data: string };
export type TerminalLine = { stream: OutputStream; text: string };

export interface ApprovalView {
  id: string;
  kind: ApprovalKind;
  reason: string | null;
  tool: string;
  input: unknown;
  payload: ApprovalPayload | null;
  tier: number;
  tainted: boolean;
  runner: ApprovalRunner | null;
  status: ApprovalStatus;
  decidedAt: string | null;
  callId: string | null;
  threadId: string | null;
}

export interface LiveTools {
  outputs: Record<string, OutputChunk[]>;
  approvals: ApprovalView[];
}

export const EMPTY_LIVE: LiveTools = { outputs: {}, approvals: [] };

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function boundCalls(approvals: ApprovalView[]): Set<string> {
  return new Set(approvals.map((approval) => approval.callId).filter((id): id is string => id !== null));
}

function openCallFor(parts: MessagePart[], tool: string, taken: Set<string>): string | null {
  const answered = new Set(parts.filter((part) => part.type === 'tool-result').map((part) => part.id));
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part?.type === 'tool-call' && part.name === tool && !answered.has(part.id) && !taken.has(part.id)) {
      return part.id;
    }
  }
  return null;
}

export function upsertApproval(list: ApprovalView[], next: ApprovalView): ApprovalView[] {
  const index = list.findIndex((item) => item.id === next.id);
  if (index === -1) {
    return [...list, next];
  }
  const current = list[index];
  if (current === undefined) {
    return list;
  }
  const merged: ApprovalView = {
    ...current,
    ...next,
    status: next.status === 'pending' && current.status !== 'pending' ? current.status : next.status,
    decidedAt: next.decidedAt ?? current.decidedAt,
    callId: next.callId ?? current.callId,
    runner: next.runner ?? current.runner,
    payload: next.payload ?? current.payload,
    threadId: next.threadId ?? current.threadId,
  };
  return list.map((item, position) => (position === index ? merged : item));
}

export function applyLiveEvent(live: LiveTools, parts: MessagePart[], event: StreamEvent, now: string): LiveTools {
  if (event.type === 'tool-output') {
    const chunks = live.outputs[event.id] ?? [];
    return {
      ...live,
      outputs: { ...live.outputs, [event.id]: [...chunks, { stream: event.stream, data: event.data }] },
    };
  }
  if (event.type === 'approval-request') {
    const view: ApprovalView = {
      id: event.approvalId,
      kind: event.kind,
      reason: event.reason,
      tool: event.tool,
      input: event.input,
      payload: event.payload,
      tier: event.tier,
      tainted: event.tainted,
      runner: event.runner,
      status: 'pending',
      decidedAt: null,
      callId: openCallFor(parts, event.tool, boundCalls(live.approvals)),
      threadId: null,
    };
    return { ...live, approvals: upsertApproval(live.approvals, view) };
  }
  if (event.type === 'approval-resolved') {
    return {
      ...live,
      approvals: live.approvals.map((approval) =>
        approval.id === event.approvalId && approval.status === 'pending'
          ? { ...approval, status: event.decision, decidedAt: approval.decidedAt ?? now }
          : approval,
      ),
    };
  }
  return live;
}

export function approvalViews(approvals: Approval[], messages: Message[], runners: ApprovalRunner[]): ApprovalView[] {
  const taken = new Set<string>();
  const sorted = [...approvals].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return sorted.map((approval) => {
    const message = messages.find((item) => item.id === approval.messageId);
    const calls = (message?.parts ?? []).filter(
      (part): part is Extract<MessagePart, { type: 'tool-call' }> =>
        part.type === 'tool-call' && part.name === approval.tool && !taken.has(part.id),
    );
    const wanted = stableJson(approval.input);
    const call = calls.find((part) => stableJson(part.input) === wanted) ?? calls[0];
    if (call !== undefined) {
      taken.add(call.id);
    }
    return {
      id: approval.id,
      kind: approval.kind,
      reason: approval.reason,
      tool: approval.tool,
      input: approval.input,
      payload: approval.payload,
      tier: approval.tier,
      tainted: approval.tainted,
      runner: runners.find((runner) => runner.id === approval.runnerId) ?? null,
      status: approval.status,
      decidedAt: approval.decidedAt,
      callId: call?.id ?? null,
      threadId: approval.threadId,
    };
  });
}

export function shellChunks(output: unknown): OutputChunk[] {
  const value = record(output);
  const chunks: OutputChunk[] = [];
  if (typeof value.stdout === 'string' && value.stdout.length > 0) {
    chunks.push({ stream: 'stdout', data: value.stdout });
  }
  if (typeof value.stderr === 'string' && value.stderr.length > 0) {
    chunks.push({ stream: 'stderr', data: value.stderr.endsWith('\n') ? value.stderr : `${value.stderr}\n` });
  }
  return chunks;
}

export function exitCodeOf(output: unknown): number | null {
  const code = record(output).exitCode;
  return typeof code === 'number' ? code : null;
}

export function terminalLines(chunks: OutputChunk[]): TerminalLine[] {
  const lines: TerminalLine[] = [];
  let current: TerminalLine | null = null;
  for (const chunk of chunks) {
    const pieces = chunk.data.split('\n');
    for (const [index, piece] of pieces.entries()) {
      const ended = index < pieces.length - 1;
      if (current === null && piece.length === 0 && !ended) {
        continue;
      }
      const line: TerminalLine = current ?? { stream: chunk.stream, text: '' };
      line.text += piece;
      current = ended ? null : line;
      if (ended) {
        lines.push(line);
      }
    }
  }
  if (current !== null && current.text.length > 0) {
    lines.push(current);
  }
  return lines;
}

export function commandOf(input: unknown): string | null {
  const command = record(input).command;
  return typeof command === 'string' ? command : null;
}

export function cwdOf(input: unknown): string | null {
  const cwd = record(input).cwd;
  return typeof cwd === 'string' && cwd.length > 0 ? cwd : null;
}

export interface Source {
  title: string;
  url: string;
  host: string;
}

export function hostOf(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(url);
  return (match?.[1] ?? url).replace(/^[^@]*@/, '').replace(/^www\./, '');
}

function sourceOf(value: unknown): Source | null {
  const item = record(value);
  if (typeof item.url !== 'string' || item.url.length === 0) {
    return null;
  }
  const host = hostOf(item.url);
  const title = typeof item.title === 'string' && item.title.trim().length > 0 ? item.title.trim() : host;
  return { title, url: item.url, host };
}

export function webSources(tool: string, output: unknown): Source[] {
  if (tool === 'web_search') {
    const results = record(output).results;
    if (!Array.isArray(results)) {
      return [];
    }
    const sources = new Map<string, Source>();
    for (const source of results.map(sourceOf)) {
      if (source !== null && !sources.has(source.url)) {
        sources.set(source.url, source);
      }
    }
    return [...sources.values()];
  }
  if (tool === 'web_fetch') {
    const source = sourceOf(output);
    return source === null ? [] : [source];
  }
  return [];
}

export function isWebTool(name: string): boolean {
  return name === 'web_search' || name === 'web_fetch';
}

export function approvalInputText(tool: string, input: unknown): string {
  const command = tool === 'shell_run' ? commandOf(input) : null;
  if (command !== null) {
    const cwd = cwdOf(input);
    return cwd === null ? `$ ${command}` : `$ ${command}\n# in ${cwd}`;
  }
  if (typeof input === 'string') {
    return input;
  }
  return JSON.stringify(input, null, 2) ?? 'null';
}
