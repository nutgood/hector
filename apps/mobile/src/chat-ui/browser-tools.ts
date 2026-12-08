import type { MessagePart } from '@hector/protocol';

type ToolResultPart = Extract<MessagePart, { type: 'tool-result' }>;

export const TAKEOVER_TOOL = 'browser_request_takeover';
export const BROWSER_CAPABILITY = 'browser';

const URL_MAX = 48;
const ELEMENT_MAX = 32;
const TITLE_MAX = 36;

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function clip(value: string, max: number): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function isBrowserTool(name: string): boolean {
  return name.startsWith('browser_');
}

export function hostOfUrl(url: string): string | null {
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/)?([^/?#\s]+)/i.exec(url.trim());
  const host = match?.[1]?.replace(/^[^@]*@/, '').replace(/^www\./i, '') ?? '';
  return host.length > 0 ? host.toLowerCase() : null;
}

export function shortUrl(url: string, max = URL_MAX): string {
  const bare = url
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^[^@/]*@/, '')
    .replace(/^www\./i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  return clip(bare.length > 0 ? bare : url, max);
}

export function pageTitle(output: unknown): string | null {
  const body = text(record(output).text) ?? text(output);
  const match = body === null ? null : /Page Title:[ \t]*(.+)/.exec(body);
  const title = match?.[1]?.trim() ?? '';
  return title.length > 0 ? clip(title, TITLE_MAX) : null;
}

function quoted(value: string | null, max = ELEMENT_MAX): string | null {
  return value === null ? null : `“${clip(value, max)}”`;
}

function charCount(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const count = [...value].length;
  return `typed ${count} ${count === 1 ? 'char' : 'chars'}`;
}

export interface BrowserSummary {
  subject: string | null;
  outcome: string | null;
}

export function summarizeBrowserTool(name: string, input: unknown, result: ToolResultPart | null): BrowserSummary {
  const args = record(input);
  const ok = result !== null && !result.isError;
  const title = ok ? pageTitle(result.output) : null;
  switch (name) {
    case 'browser_navigate': {
      const url = text(args.url);
      return { subject: url === null ? null : shortUrl(url), outcome: title };
    }
    case 'browser_snapshot':
    case 'browser_navigate_back':
      return { subject: null, outcome: title };
    case 'browser_click':
      return { subject: quoted(text(args.element)), outcome: null };
    case 'browser_type':
      return { subject: quoted(text(args.element)), outcome: charCount(text(args.text)) };
    case 'browser_select_option': {
      const values = Array.isArray(args.values) ? args.values.filter((value) => typeof value === 'string') : [];
      return {
        subject: quoted(text(args.element)),
        outcome: values.length > 0 ? `← ${clip(values.join(', '), ELEMENT_MAX)}` : null,
      };
    }
    case 'browser_press_key':
      return { subject: text(args.key), outcome: null };
    case 'browser_tabs':
      return { subject: text(args.action), outcome: null };
    case 'browser_take_screenshot':
      return {
        subject: quoted(text(args.element)) ?? (args.fullPage === true ? 'full page' : null),
        outcome: result?.thumbnailOmitted === true ? 'too large to preview' : null,
      };
    case TAKEOVER_TOOL:
      return { subject: text(args.reason) === null ? null : clip(String(args.reason), URL_MAX), outcome: null };
    default:
      return { subject: null, outcome: null };
  }
}

export function lastBrowserUrl(parts: MessagePart[]): string | null {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part?.type === 'tool-call' && part.name === 'browser_navigate') {
      const url = text(record(part.input).url);
      if (url !== null) {
        return url;
      }
    }
  }
  return null;
}

export function usedBrowser(parts: MessagePart[]): boolean {
  return parts.some((part) => part.type === 'tool-call' && isBrowserTool(part.name));
}

export function takeoverTitle(reason: string | null, host: string | null): string {
  const stripped = reason?.replace(/^\s*(hector\s+)?needs you\s*[:·-]?\s*/i, '').trim() ?? '';
  const what = stripped.length > 0 ? stripped : 'the browser';
  return host === null ? what : `${what} on ${host}`;
}

export function thumbnailUri(result: ToolResultPart | null): string | null {
  const thumbnail = result?.thumbnail;
  return thumbnail === undefined ? null : `data:${thumbnail.mediaType};base64,${thumbnail.data}`;
}
