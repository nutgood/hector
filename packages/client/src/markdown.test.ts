import { describe, expect, test } from 'bun:test';
import { type Block, type Inline, markdownPreview, parseInline, parseMarkdown, safeHref } from './markdown';

const text = (value: string): Inline => ({ type: 'text', text: value });
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children });

describe('parseInline', () => {
  const cases: Record<string, [string, Inline[]]> = {
    'plain text': ['hello there', [text('hello there')]],
    'joins soft line breaks': ['one\ntwo', [text('one two')]],
    'hard break': ['one  \ntwo', [text('one'), { type: 'break' }, text('two')]],
    strong: ['a **bold** move', [text('a '), { type: 'strong', children: [text('bold')] }, text(' move')]],
    emphasis: ['so *very* nice', [text('so '), { type: 'em', children: [text('very')] }, text(' nice')]],
    'underscores inside words stay text': ['snake_case_name', [text('snake_case_name')]],
    'code keeps markup': ['run `**x**` now', [text('run '), { type: 'code', text: '**x**' }, text(' now')]],
    'app link': ['[Brief](/inbox/42)', [{ type: 'link', href: '/inbox/42', children: [text('Brief')] }]],
    'web link': [
      'see [docs](https://example.com/a?b=1)',
      [text('see '), { type: 'link', href: 'https://example.com/a?b=1', children: [text('docs')] }],
    ],
    'bare url drops trailing punctuation': [
      'go to https://example.com/page.',
      [
        text('go to '),
        { type: 'link', href: 'https://example.com/page', children: [text('https://example.com/page')] },
        text('.'),
      ],
    ],
    'bold inside link label': [
      '[**big**](https://a.b)',
      [{ type: 'link', href: 'https://a.b', children: [{ type: 'strong', children: [text('big')] }] }],
    ],
  };
  for (const [name, [input, expected]] of Object.entries(cases)) {
    test(name, () => {
      expect(parseInline(input)).toEqual(expected);
    });
  }
});

test('an unsafe link stays text', () => {
  expect(parseInline('[x](javascript:alert(1))').every((node) => node.type === 'text')).toBe(true);
});

describe('parseMarkdown', () => {
  test('headings, paragraphs and rules', () => {
    expect(parseMarkdown('# Title\n\nFirst line\nsecond line\n\n---\nAfter')).toEqual([
      { type: 'heading', level: 1, children: [text('Title')] },
      paragraph(text('First line second line')),
      { type: 'rule' },
      paragraph(text('After')),
    ]);
  });

  test('bullet list with a nested ordered list', () => {
    expect(parseMarkdown('- one\n- two\n  1. a\n  2. b\n- three')).toEqual([
      {
        type: 'list',
        ordered: false,
        start: 1,
        items: [
          [paragraph(text('one'))],
          [
            paragraph(text('two')),
            { type: 'list', ordered: true, start: 1, items: [[paragraph(text('a'))], [paragraph(text('b'))]] },
          ],
          [paragraph(text('three'))],
        ],
      },
    ]);
  });

  test('ordered list keeps its start number', () => {
    const [list] = parseMarkdown('3. c\n4. d');
    expect(list).toMatchObject({ type: 'list', ordered: true, start: 3 });
  });

  test('loose list items separated by blank lines stay one list', () => {
    const blocks = parseMarkdown('- a\n\n- b');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: 'list', items: [[paragraph(text('a'))], [paragraph(text('b'))]] });
  });

  test('fenced code is kept verbatim', () => {
    expect(parseMarkdown('```ts\nconst a = **1**;\n```\nafter')).toEqual([
      { type: 'code', text: 'const a = **1**;' },
      paragraph(text('after')),
    ]);
  });

  test('block quotes parse their content', () => {
    expect(parseMarkdown('> quoted\n> **line**')).toEqual([
      { type: 'quote', children: [paragraph(text('quoted '), { type: 'strong', children: [text('line')] })] },
    ]);
  });

  test('pursuit deliverable body', () => {
    const blocks = parseMarkdown('**Noticed** prices → **did** compared → **here it is**\n\nThree options.');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: 'paragraph' });
  });

  test('deep nesting is bounded', () => {
    const deep = `${'> '.repeat(40)}x`;
    expect(() => parseMarkdown(deep)).not.toThrow();
  });
});

describe('safeHref', () => {
  const cases: Record<string, [string, string | null]> = {
    https: ['https://a.b', 'https://a.b'],
    mailto: ['mailto:me@a.b', 'mailto:me@a.b'],
    'app path': ['/threads/1', '/threads/1'],
    'protocol-relative': ['//evil.com', null],
    javascript: ['javascript:alert(1)', null],
    data: ['data:text/html,x', null],
  };
  for (const [name, [input, expected]] of Object.entries(cases)) {
    test(name, () => expect(safeHref(input)).toBe(expected));
  }
});

describe('markdownPreview', () => {
  test('flattens markup into one line', () => {
    expect(markdownPreview('**Noticed** a thing\n\n- [one](/inbox/1) · `08:00`\n- two', 200)).toBe(
      'Noticed a thing one · 08:00 · two',
    );
  });

  test('truncates with an ellipsis', () => {
    expect(markdownPreview('abcdefghij', 6)).toBe('abcde…');
  });
});
