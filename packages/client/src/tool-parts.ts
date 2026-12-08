import type { MessagePart, StreamEvent } from '@hector/protocol';
import { isBrowserTool, summarizeBrowserTool } from './browser-tools';

type ToolCallPart = Extract<MessagePart, { type: 'tool-call' }>;
type ToolResultPart = Extract<MessagePart, { type: 'tool-result' }>;

export type Segment =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'tool'; key: string; call: ToolCallPart; result: ToolResultPart | null };

export function appendStreamEvent(parts: MessagePart[], event: StreamEvent): MessagePart[] {
  if (event.type === 'delta') {
    const last = parts.at(-1);
    if (last?.type === 'text') {
      return [...parts.slice(0, -1), { type: 'text', text: last.text + event.text }];
    }
    return [...parts, { type: 'text', text: event.text }];
  }
  if (event.type === 'tool-call' || event.type === 'tool-result') {
    return [...parts, event];
  }
  return parts;
}

export function segmentsOf(parts: MessagePart[]): Segment[] {
  const results = new Map<string, ToolResultPart>();
  for (const part of parts) {
    if (part.type === 'tool-result') {
      results.set(part.id, part);
    }
  }
  const segments: Segment[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.type === 'text') {
      if (part.text.trim().length > 0) {
        segments.push({ kind: 'text', key: `text-${index}`, text: part.text });
      }
    } else if (part.type === 'tool-call') {
      segments.push({
        kind: 'tool',
        key: `tool-${part.id}-${index}`,
        call: part,
        result: results.get(part.id) ?? null,
      });
    }
  }
  return segments;
}

export function awaitingNextStep(parts: MessagePart[]): boolean {
  const meaningful = parts.filter((part) => part.type !== 'text' || part.text.trim().length > 0);
  return meaningful.at(-1)?.type === 'tool-result';
}

export function hasToolCalls(parts: MessagePart[]): boolean {
  return parts.some((part) => part.type === 'tool-call');
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function clip(value: string, max: number): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function location(input: Record<string, unknown>): string | null {
  const scope = text(input.scope);
  const path = text(input.path);
  if (path === null) {
    return null;
  }
  return scope === null ? path : `${scope}/${path}`;
}

function versionOf(output: unknown): string | null {
  const version = record(output).version;
  return typeof version === 'number' ? `v${version}` : null;
}

function genericSummary(input: unknown): string | null {
  const values = Object.values(record(input))
    .map((value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : null))
    .filter((value): value is string => value !== null && value.length > 0);
  if (values.length > 0) {
    return clip(values.join(' · '), 64);
  }
  if (typeof input === 'string') {
    return clip(input, 64);
  }
  return null;
}

export interface ToolSummary {
  subject: string | null;
  outcome: string | null;
}

export function summarizeTool(name: string, input: unknown, result: ToolResultPart | null): ToolSummary {
  if (isBrowserTool(name)) {
    return summarizeBrowserTool(name, input, result);
  }
  const args = record(input);
  const output = result === null || result.isError ? undefined : result.output;
  if (name === 'memory_write' || name === 'memory_read') {
    return { subject: location(args), outcome: versionOf(output) };
  }
  if (name === 'memory_search') {
    const query = text(args.query);
    return {
      subject: query === null ? null : `“${clip(query, 48)}”`,
      outcome: Array.isArray(output) ? plural(output.length, 'result', 'results') : null,
    };
  }
  if (name === 'memory_list') {
    return {
      subject: text(args.scope) ?? 'all scopes',
      outcome: Array.isArray(output) ? plural(output.length, 'file', 'files') : null,
    };
  }
  if (name === 'fs_read' || name === 'fs_write' || name === 'fs_list') {
    return { subject: text(args.path), outcome: fsOutcome(name, args, output) };
  }
  if (name === 'shell_run') {
    const command = text(args.command);
    const code = record(output).exitCode;
    return {
      subject: command === null ? null : `$ ${clip(command, 56)}`,
      outcome: typeof code === 'number' ? `exit ${code}` : null,
    };
  }
  if (name === 'web_search') {
    const query = text(args.query);
    const results = record(output).results;
    return {
      subject: query === null ? null : `“${clip(query, 48)}”`,
      outcome: Array.isArray(results) ? plural(results.length, 'result', 'results') : null,
    };
  }
  if (name === 'web_fetch') {
    return { subject: text(args.url) === null ? null : clip(String(args.url), 56), outcome: null };
  }
  return { subject: genericSummary(input), outcome: null };
}

function fsOutcome(name: string, args: Record<string, unknown>, output: unknown): string | null {
  if (name === 'fs_write') {
    return text(args.mode);
  }
  if (name === 'fs_list') {
    const entries = Array.isArray(output) ? output : record(output).entries;
    return Array.isArray(entries) ? plural(entries.length, 'entry', 'entries') : null;
  }
  return null;
}

export function prettyJson(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value === undefined) {
    return 'null';
  }
  return JSON.stringify(value, null, 2) ?? 'null';
}

export function toolErrorText(result: ToolResultPart | null): string | null {
  if (result === null || !result.isError) {
    return null;
  }
  return text(record(result.output).error) ?? 'tool failed';
}
