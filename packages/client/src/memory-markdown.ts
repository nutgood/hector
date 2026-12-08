export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; children: Inline[] }
  | { kind: 'em'; children: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'link'; href: string; children: Inline[] };

export type ListItem = { depth: number; checked: boolean | null; content: Inline[] };

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; content: Inline[] }
  | { kind: 'paragraph'; content: Inline[] }
  | { kind: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'quote'; content: Inline[] }
  | { kind: 'rule' };

const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|(\d{1,9})[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i;

export function safeHref(href: string): string | null {
  const trimmed = href.trim();
  return SAFE_HREF.test(trimmed) ? trimmed : null;
}

function findClosing(text: string, marker: string, from: number): number {
  let index = text.indexOf(marker, from);
  while (index !== -1 && text[index - 1] === ' ') {
    index = text.indexOf(marker, index + marker.length);
  }
  return index;
}

function pushText(out: Inline[], text: string): void {
  if (text.length === 0) return;
  const last = out[out.length - 1];
  if (last?.kind === 'text') {
    last.text += text;
  } else {
    out.push({ kind: 'text', text });
  }
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const rest = text.slice(index);
    if (char === '\\' && index + 1 < text.length) {
      pushText(out, text[index + 1] ?? '');
      index += 2;
      continue;
    }
    if (char === '`') {
      const end = text.indexOf('`', index + 1);
      if (end > index + 1) {
        out.push({ kind: 'code', text: text.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    }
    if (rest.startsWith('**') || rest.startsWith('__')) {
      const marker = rest.slice(0, 2);
      const end = findClosing(text, marker, index + 2);
      if (end > index + 2 && text[index + 2] !== ' ') {
        out.push({ kind: 'strong', children: parseInline(text.slice(index + 2, end)) });
        index = end + 2;
        continue;
      }
    }
    if ((char === '*' || char === '_') && text[index + 1] !== ' ' && text[index + 1] !== char) {
      const wordInside = char === '_' && index > 0 && /\w/.test(text[index - 1] ?? '');
      const end = findClosing(text, char, index + 1);
      if (!wordInside && end > index + 1) {
        out.push({ kind: 'em', children: parseInline(text.slice(index + 1, end)) });
        index = end + 1;
        continue;
      }
    }
    if (char === '[') {
      const match = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
      if (match !== null) {
        const href = safeHref(match[2] ?? '');
        const children = parseInline(match[1] ?? '');
        if (href === null) {
          out.push(...children);
        } else {
          out.push({ kind: 'link', href, children });
        }
        index += match[0].length;
        continue;
      }
    }
    if (rest.startsWith('http://') || rest.startsWith('https://')) {
      const match = /^https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/.exec(rest);
      if (match !== null) {
        out.push({ kind: 'link', href: match[0], children: [{ kind: 'text', text: match[0] }] });
        index += match[0].length;
        continue;
      }
    }
    pushText(out, char ?? '');
    index += 1;
  }
  return out;
}

function isBlockStart(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || LIST_ITEM.test(line) || QUOTE.test(line);
}

function headingLevel(hashes: number): 1 | 2 | 3 | 4 {
  return hashes <= 1 ? 1 : hashes === 2 ? 2 : hashes === 3 ? 3 : 4;
}

function listItem(match: RegExpExecArray): ListItem {
  const indent = (match[1] ?? '').replace(/\t/g, '  ').length;
  const body = match[4] ?? '';
  const task = TASK.exec(body);
  return {
    depth: Math.min(3, Math.floor(indent / 2)),
    checked: task === null ? null : task[1] !== ' ',
    content: parseInline(task === null ? body : (task[2] ?? '')),
  };
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim().length === 0) {
      index += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence !== null) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith(fence[1] ?? '```')) {
        body.push(lines[index] ?? '');
        index += 1;
      }
      blocks.push({ kind: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      index += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      blocks.push({
        kind: 'heading',
        level: headingLevel((heading[1] ?? '#').length),
        content: parseInline(heading[2] ?? ''),
      });
      index += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' });
      index += 1;
      continue;
    }
    const first = LIST_ITEM.exec(line);
    if (first !== null) {
      const ordered = first[3] !== undefined;
      const items: ListItem[] = [];
      while (index < lines.length) {
        const match = LIST_ITEM.exec(lines[index] ?? '');
        if (match === null) {
          const continuation = lines[index] ?? '';
          const last = items[items.length - 1];
          if (last !== undefined && /^\s{2,}\S/.test(continuation) && !isBlockStart(continuation)) {
            last.content.push({ kind: 'text', text: ' ' }, ...parseInline(continuation.trim()));
            index += 1;
            continue;
          }
          break;
        }
        items.push(listItem(match));
        index += 1;
      }
      blocks.push({ kind: 'list', ordered, start: ordered ? Number(first[3]) : 1, items });
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (index < lines.length) {
        const match = QUOTE.exec(lines[index] ?? '');
        if (match === null) break;
        body.push(match[1] ?? '');
        index += 1;
      }
      blocks.push({ kind: 'quote', content: parseInline(body.join(' ').trim()) });
      continue;
    }
    const body: string[] = [line.trim()];
    index += 1;
    while (index < lines.length) {
      const next = lines[index] ?? '';
      if (next.trim().length === 0 || isBlockStart(next)) break;
      body.push(next.trim());
      index += 1;
    }
    blocks.push({ kind: 'paragraph', content: parseInline(body.join(' ')) });
  }
  return blocks;
}
