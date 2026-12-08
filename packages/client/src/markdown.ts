export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'break' };

export type Block =
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { type: 'code'; text: string }
  | { type: 'quote'; children: Block[] }
  | { type: 'rule' };

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?/;
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const MAX_DEPTH = 8;

function isBlank(line: string): boolean {
  return line.trim().length === 0;
}

function startsBlock(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line);
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function dedent(line: string, width: number): string {
  return line.slice(Math.min(width, indentOf(line)));
}

function readFence(lines: string[], start: number): { block: Block; next: number } {
  const opener = FENCE.exec(lines[start] ?? '')?.[1] ?? '```';
  const body: string[] = [];
  let index = start + 1;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim().startsWith(opener)) {
      index += 1;
      break;
    }
    body.push(line);
    index += 1;
  }
  return { block: { type: 'code', text: body.join('\n') }, next: index };
}

function readList(lines: string[], start: number, depth: number): { block: Block; next: number } {
  const first = LIST_ITEM.exec(lines[start] ?? '');
  const baseIndent = first?.[1]?.length ?? 0;
  const marker = first?.[2] ?? '-';
  const ordered = /^\d/.test(marker);
  const items: Block[][] = [];
  let index = start;
  while (index < lines.length) {
    const match = LIST_ITEM.exec(lines[index] ?? '');
    if (match === null || (match[1]?.length ?? 0) !== baseIndent || /^\d/.test(match[2] ?? '') !== ordered) {
      break;
    }
    const contentIndent = baseIndent + (match[2]?.length ?? 1) + 1;
    const itemLines = [match[3] ?? ''];
    index += 1;
    while (index < lines.length) {
      const line = lines[index] ?? '';
      if (isBlank(line)) {
        const following = lines[index + 1];
        if (following !== undefined && !isBlank(following) && indentOf(following) > baseIndent) {
          itemLines.push('');
          index += 1;
          continue;
        }
        break;
      }
      if (indentOf(line) > baseIndent) {
        itemLines.push(dedent(line, contentIndent));
        index += 1;
        continue;
      }
      if (startsBlock(line)) {
        break;
      }
      itemLines.push(line.trim());
      index += 1;
    }
    items.push(parseLines(itemLines, depth + 1));
    if (isBlank(lines[index] ?? '') && LIST_ITEM.test(lines[index + 1] ?? '')) {
      index += 1;
    }
  }
  const start1 = ordered ? Number.parseInt(marker, 10) : 1;
  return { block: { type: 'list', ordered, start: start1, items }, next: index };
}

function parseLines(lines: string[], depth: number): Block[] {
  if (depth > MAX_DEPTH) {
    return [{ type: 'paragraph', children: parseInline(lines.join(' ')) }];
  }
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (isBlank(line)) {
      index += 1;
      continue;
    }
    if (FENCE.test(line)) {
      const { block, next } = readFence(lines, index);
      blocks.push(block);
      index = next;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      blocks.push({ type: 'heading', level: heading[1]?.length ?? 1, children: parseInline(heading[2] ?? '') });
      index += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      index += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && QUOTE.test(lines[index] ?? '')) {
        quoted.push((lines[index] ?? '').replace(QUOTE, ''));
        index += 1;
      }
      blocks.push({ type: 'quote', children: parseLines(quoted, depth + 1) });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const { block, next } = readList(lines, index, depth);
      blocks.push(block);
      index = next;
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? '';
      if (isBlank(current) || (paragraph.length > 0 && startsBlock(current))) {
        break;
      }
      paragraph.push(current);
      index += 1;
    }
    blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) });
  }
  return blocks;
}

export function parseMarkdown(source: string): Block[] {
  return parseLines(source.replace(/\r\n?/g, '\n').split('\n'), 0);
}

export function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\') ? trimmed : null;
}

export function isAppHref(href: string): boolean {
  return href.startsWith('/');
}

type InlineRule = {
  pattern: RegExp;
  build: (match: RegExpExecArray) => Inline[];
};

function linkOrText(children: Inline[], href: string, raw: string): Inline[] {
  const safe = safeHref(href);
  return safe === null ? [{ type: 'text', text: raw }] : [{ type: 'link', href: safe, children }];
}

const INLINE_RULES: InlineRule[] = [
  { pattern: /`([^`\n]+)`/, build: (match) => [{ type: 'code', text: match[1] ?? '' }] },
  {
    pattern: /\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/,
    build: (match) => linkOrText(parseInline(match[1] ?? ''), match[2] ?? '', match[0]),
  },
  {
    pattern: /<(https?:\/\/[^>\s]+)>/,
    build: (match) => linkOrText([{ type: 'text', text: match[1] ?? '' }], match[1] ?? '', match[0]),
  },
  {
    pattern: /\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__/,
    build: (match) => [{ type: 'strong', children: parseInline(match[1] ?? match[2] ?? '') }],
  },
  {
    pattern: /\*(?=[^\s*])([^*\n]*?[^\s*])\*|(?<![\p{L}\p{N}])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}])/u,
    build: (match) => [{ type: 'em', children: parseInline(match[1] ?? match[2] ?? '') }],
  },
  {
    pattern: /https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/,
    build: (match) => linkOrText([{ type: 'text', text: match[0] }], match[0], match[0]),
  },
  { pattern: / {2,}\n|\\\n/, build: () => [{ type: 'break' }] },
];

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

export function parseInline(source: string): Inline[] {
  const nodes: Inline[] = [];
  let rest = source;
  while (rest.length > 0) {
    let best: { match: RegExpExecArray; rule: InlineRule } | null = null;
    for (const rule of INLINE_RULES) {
      const match = rule.pattern.exec(rest);
      if (match !== null && (best === null || match.index < best.match.index)) {
        best = { match, rule };
      }
    }
    if (best === null) {
      pushText(nodes, rest);
      break;
    }
    pushText(nodes, rest.slice(0, best.match.index));
    for (const node of best.rule.build(best.match)) {
      if (node.type === 'text') {
        pushText(nodes, node.text);
      } else {
        nodes.push(node);
      }
    }
    rest = rest.slice(best.match.index + best.match[0].length);
  }
  return nodes;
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
      return block.items.map((item) => item.map(blockText).join(' ')).join(' · ');
    case 'quote':
      return block.children.map(blockText).join(' ');
    case 'code':
      return block.text;
    case 'rule':
      return '';
  }
}

export function markdownPreview(source: string, max: number): string {
  const text = parseMarkdown(source).map(blockText).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
