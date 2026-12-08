import { lexer, type MarkedToken, type Token, type Tokens } from 'marked';

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'break' };

export type ListItem = { checked: boolean | null; children: Block[] };

export type CellAlign = 'left' | 'center' | 'right' | null;

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; loose: boolean; items: ListItem[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'quote'; children: Block[] }
  | { type: 'table'; align: CellAlign[]; header: Inline[][]; rows: Inline[][][] }
  | { type: 'rule' };

export type LinkTarget = { kind: 'app'; path: string } | { kind: 'web'; href: string };

const MAX_DEPTH = 8;
const APP_ORIGIN = 'https://app.invalid';
const WEB_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function appTarget(path: string): LinkTarget | null {
  try {
    const url = new URL(path, APP_ORIGIN);
    return url.origin === APP_ORIGIN ? { kind: 'app', path: `${url.pathname}${url.search}${url.hash}` } : null;
  } catch {
    return null;
  }
}

export function linkTarget(href: string): LinkTarget | null {
  const trimmed = href.trim();
  if (trimmed.startsWith('/')) {
    return appTarget(trimmed);
  }
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) {
    return null;
  }
  try {
    return WEB_PROTOCOLS.has(new URL(trimmed).protocol) ? { kind: 'web', href: trimmed } : null;
  } catch {
    return null;
  }
}

export function safeHref(href: string): string | null {
  const target = linkTarget(href);
  return target === null ? null : target.kind === 'app' ? target.path : target.href;
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#')) {
      const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function pushText(nodes: Inline[], text: string): void {
  if (text.length === 0) {
    return;
  }
  const flattened = text.replace(/\n/g, ' ');
  const last = nodes[nodes.length - 1];
  if (last?.type === 'text') {
    last.text += flattened;
  } else {
    nodes.push({ type: 'text', text: flattened });
  }
}

function pushAll(nodes: Inline[], children: Inline[]): void {
  for (const child of children) {
    if (child.type === 'text') {
      pushText(nodes, child.text);
    } else {
      nodes.push(child);
    }
  }
}

function asMarked(token: Token): MarkedToken {
  return token as MarkedToken;
}

function linkNode(href: string, children: Inline[]): Inline[] {
  const safe = safeHref(href);
  return safe === null ? children : [{ type: 'link', href: safe, children }];
}

function inlineNodes(token: MarkedToken, inLink: boolean): Inline[] {
  switch (token.type) {
    case 'text':
      return token.tokens !== undefined && token.tokens.length > 0
        ? toInline(token.tokens, inLink)
        : [{ type: 'text', text: token.escaped === true ? token.text : decodeEntities(token.text) }];
    case 'escape':
    case 'html':
      return [{ type: 'text', text: token.text }];
    case 'strong':
    case 'em':
    case 'del':
      return [{ type: token.type, children: toInline(token.tokens, inLink) }];
    case 'codespan':
      return [{ type: 'code', text: decodeEntities(token.text) }];
    case 'br':
      return [{ type: 'break' }];
    case 'link': {
      const children = toInline(token.tokens, true);
      return inLink ? children : linkNode(token.href, children);
    }
    case 'image': {
      const label: Inline[] = [{ type: 'text', text: token.text.length > 0 ? token.text : token.href }];
      return inLink ? label : linkNode(token.href, label);
    }
    case 'checkbox':
      return [];
    default:
      return 'raw' in token && typeof token.raw === 'string' ? [{ type: 'text', text: token.raw }] : [];
  }
}

function toInline(tokens: readonly Token[], inLink = false): Inline[] {
  const nodes: Inline[] = [];
  for (const token of tokens) {
    pushAll(nodes, inlineNodes(asMarked(token), inLink));
  }
  return nodes;
}

function headingLevel(depth: number): 1 | 2 | 3 | 4 | 5 | 6 {
  const level = Math.min(6, Math.max(1, depth));
  return level as 1 | 2 | 3 | 4 | 5 | 6;
}

function listBlock(token: Tokens.List, depth: number): Block {
  return {
    type: 'list',
    ordered: token.ordered,
    start: token.ordered && typeof token.start === 'number' ? token.start : 1,
    loose: token.loose,
    items: token.items.map((item) => ({
      checked: item.task ? item.checked === true : null,
      children: toBlocks(item.tokens, depth + 1),
    })),
  };
}

function tableBlock(token: Tokens.Table): Block {
  return {
    type: 'table',
    align: token.align,
    header: token.header.map((cell) => toInline(cell.tokens)),
    rows: token.rows.map((row) => row.map((cell) => toInline(cell.tokens))),
  };
}

function blockOf(token: MarkedToken, depth: number): Block | null {
  switch (token.type) {
    case 'space':
    case 'def':
    case 'checkbox':
      return null;
    case 'heading':
      return { type: 'heading', level: headingLevel(token.depth), children: toInline(token.tokens) };
    case 'paragraph':
      return { type: 'paragraph', children: toInline(token.tokens) };
    case 'text':
      return { type: 'paragraph', children: inlineNodes(token, false) };
    case 'html':
      return { type: 'paragraph', children: [{ type: 'text', text: token.text.trim() }] };
    case 'code':
      return { type: 'code', lang: token.lang?.trim().split(/\s+/)[0] ?? '', text: token.text };
    case 'blockquote':
      return { type: 'quote', children: toBlocks(token.tokens, depth + 1) };
    case 'hr':
      return { type: 'rule' };
    case 'list':
      return listBlock(token, depth);
    case 'table':
      return tableBlock(token);
    default: {
      const children = inlineNodes(token, false);
      return children.length === 0 ? null : { type: 'paragraph', children };
    }
  }
}

function toBlocks(tokens: readonly Token[], depth: number): Block[] {
  if (depth > MAX_DEPTH) {
    const text = tokens.map((token) => ('raw' in token && typeof token.raw === 'string' ? token.raw : '')).join(' ');
    return [{ type: 'paragraph', children: [{ type: 'text', text: text.replace(/\s+/g, ' ').trim() }] }];
  }
  const blocks: Block[] = [];
  for (const token of tokens) {
    const block = blockOf(asMarked(token), depth);
    if (block !== null) {
      blocks.push(block);
    }
  }
  return blocks;
}

export function parseMarkdown(source: string): Block[] {
  return toBlocks(lexer(source.replace(/\r\n?/g, '\n'), { gfm: true, breaks: false }), 0);
}

function inlineText(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text' || node.type === 'code') {
        return node.text;
      }
      return node.type === 'break' ? ' ' : inlineText(node.children);
    })
    .join('');
}

function blockText(block: Block): string {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return inlineText(block.children);
    case 'list':
      return block.items.map((item) => item.children.map(blockText).join(' ')).join(' · ');
    case 'quote':
      return block.children.map(blockText).join(' ');
    case 'code':
      return block.text;
    case 'table':
      return [block.header, ...block.rows].map((row) => row.map(inlineText).join(' · ')).join(' · ');
    case 'rule':
      return '';
  }
}

const ALIGN_RULE: Record<string, string> = { left: ':---', center: ':---:', right: '---:' };

export function tableMarkdown(block: Extract<Block, { type: 'table' }>): string {
  const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const cellText = (cell: Inline[]) => inlineText(cell).replaceAll('|', '\\|');
  const rule = block.header.map((_, index) => ALIGN_RULE[block.align[index] ?? ''] ?? '---');
  return [row(block.header.map(cellText)), row(rule), ...block.rows.map((cells) => row(cells.map(cellText)))].join(
    '\n',
  );
}

export function markdownPreview(source: string, max: number): string {
  const text = parseMarkdown(source).map(blockText).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
