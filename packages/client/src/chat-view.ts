import type { Approval, AttachmentInfo, Message, Model, Thread } from '@hector/protocol';
import type { ApprovalView } from './live-tools';
import type { Segment } from './tool-parts';

export const PENDING_USER_MESSAGE_ID = 'pending-user';

export function optimisticUserMessage(content: string, attachments: AttachmentInfo[], now: string): Message {
  return {
    id: PENDING_USER_MESSAGE_ID,
    role: 'user',
    content,
    parts: [{ type: 'text', text: content }],
    attachments,
    model: null,
    status: 'complete',
    error: null,
    usage: null,
    createdAt: now,
  };
}

export function approvalViewOf(approval: Approval): ApprovalView {
  return {
    id: approval.id,
    kind: approval.kind,
    reason: approval.reason,
    tool: approval.tool,
    input: approval.input,
    payload: approval.payload,
    tier: approval.tier,
    tainted: approval.tainted,
    runner: null,
    status: approval.status,
    decidedAt: approval.decidedAt,
    callId: null,
    threadId: approval.threadId,
  };
}

export function cwdProblem(cwd: string): string | null {
  const value = cwd.trim();
  if (value.length === 0 || value.startsWith('/')) {
    return null;
  }
  return 'Use an absolute path, starting with /.';
}

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function matchesAll(haystack: string, query: string): boolean {
  const terms = normalize(query).split(' ').filter(Boolean);
  const text = normalize(haystack);
  return terms.every((term) => text.includes(term));
}

export function filterThreads(threads: Thread[], query: string): Thread[] {
  return threads.filter((thread) => matchesAll(thread.title, query));
}

export interface ModelGroup {
  provider: string;
  models: Model[];
}

export function groupModelsByProvider(models: Model[]): ModelGroup[] {
  const groups = new Map<string, Model[]>();
  for (const model of models) {
    groups.set(model.providerName, [...(groups.get(model.providerName) ?? []), model]);
  }
  return [...groups].map(([provider, entries]) => ({ provider, models: entries }));
}

export function filterModels(models: Model[], query: string): Model[] {
  return models.filter((model) => matchesAll(`${model.modelId} ${model.providerName}`, query));
}

export function providerMonogram(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const letters = words.length > 1 ? `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}` : (words[0] ?? '').slice(0, 2);
  return letters.toUpperCase();
}

const MAX_STEPS_NOTE = /\s*(Stopped after \d+ tool steps\. Say "continue" to keep going\.)\s*$/;

export function splitMaxStepsNote(text: string): { text: string; note: string | null } {
  const match = MAX_STEPS_NOTE.exec(text);
  if (match === null) {
    return { text, note: null };
  }
  return { text: text.slice(0, match.index), note: match[1] ?? null };
}

type ToolSegment = Extract<Segment, { kind: 'tool' }>;

export type TranscriptBlock =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'note'; key: string; text: string }
  | { kind: 'tools'; key: string; segments: ToolSegment[] }
  | { kind: 'call'; key: string; segment: ToolSegment };

export function transcriptBlocks(segments: Segment[], ownBlock: (segment: ToolSegment) => boolean): TranscriptBlock[] {
  const blocks: TranscriptBlock[] = [];
  for (const segment of segments) {
    const last = blocks.at(-1);
    if (segment.kind === 'text') {
      const { text, note } = splitMaxStepsNote(segment.text);
      if (text.trim().length > 0) {
        blocks.push({ kind: 'text', key: segment.key, text });
      }
      if (note !== null) {
        blocks.push({ kind: 'note', key: `${segment.key}-note`, text: note });
      }
    } else if (ownBlock(segment)) {
      blocks.push({ kind: 'call', key: segment.key, segment });
    } else if (last?.kind === 'tools') {
      last.segments.push(segment);
    } else {
      blocks.push({ kind: 'tools', key: segment.key, segments: [segment] });
    }
  }
  return blocks;
}

export type ComposerKey = 'send' | 'newline' | null;

export function composerKeyAction(event: {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  isComposing: boolean;
}): ComposerKey {
  if (event.key !== 'Enter' || event.isComposing) {
    return null;
  }
  if (event.shiftKey || event.altKey) {
    return 'newline';
  }
  return 'send';
}

export type ToolKind = 'terminal' | 'read' | 'write' | 'list' | 'search' | 'web' | 'memory' | 'browser' | 'tool';

const TOOL_VERBS: Record<string, [kind: ToolKind, done: string, running: string]> = {
  shell_run: ['terminal', 'Ran', 'Running'],
  fs_read: ['read', 'Read', 'Reading'],
  fs_write: ['write', 'Wrote', 'Writing'],
  fs_list: ['list', 'Listed', 'Listing'],
  web_search: ['search', 'Searched the web for', 'Searching the web for'],
  web_fetch: ['web', 'Fetched', 'Fetching'],
  memory_read: ['memory', 'Read memory', 'Reading memory'],
  memory_write: ['memory', 'Saved memory', 'Saving memory'],
  memory_search: ['memory', 'Searched memory for', 'Searching memory for'],
  memory_list: ['memory', 'Listed memory', 'Listing memory'],
  browser_navigate: ['browser', 'Opened', 'Opening'],
  browser_navigate_back: ['browser', 'Went back', 'Going back'],
  browser_snapshot: ['browser', 'Read the page', 'Reading the page'],
  browser_click: ['browser', 'Clicked', 'Clicking'],
  browser_type: ['browser', 'Typed into', 'Typing into'],
  browser_select_option: ['browser', 'Selected', 'Selecting'],
  browser_press_key: ['browser', 'Pressed', 'Pressing'],
  browser_tabs: ['browser', 'Browser tabs', 'Browser tabs'],
  browser_take_screenshot: ['browser', 'Took a screenshot', 'Taking a screenshot'],
  browser_request_takeover: ['browser', 'Asked you to take over', 'Asking you to take over'],
};

export function toolVerb(name: string, running: boolean): { kind: ToolKind; verb: string } {
  const known = TOOL_VERBS[name];
  if (known !== undefined) {
    return { kind: known[0], verb: running ? known[2] : known[1] };
  }
  return {
    kind: name.startsWith('browser_') ? 'browser' : 'tool',
    verb: running ? `Calling ${name}` : `Called ${name}`,
  };
}
