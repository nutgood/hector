import { describe, expect, test } from 'bun:test';
import {
  type Block,
  type Inline,
  linkTarget,
  markdownPreview,
  parseMarkdown,
  safeHref,
  tableMarkdown,
} from './markdown';

const text = (value: string): Inline => ({ type: 'text', text: value });
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children });

function inline(source: string): Inline[] {
  const [first] = parseMarkdown(source);
  return first?.type === 'paragraph' ? first.children : [];
}

describe('inline', () => {
  const cases: Record<string, [string, Inline[]]> = {
    'plain text': ['hello there', [text('hello there')]],
    'joins soft line breaks': ['one\ntwo', [text('one two')]],
    'hard break': ['one  \ntwo', [text('one'), { type: 'break' }, text('two')]],
    strong: ['a **bold** move', [text('a '), { type: 'strong', children: [text('bold')] }, text(' move')]],
    emphasis: ['so *very* nice', [text('so '), { type: 'em', children: [text('very')] }, text(' nice')]],
    strikethrough: ['~~gone~~ now', [{ type: 'del', children: [text('gone')] }, text(' now')]],
    'underscores inside words stay text': ['snake_case_name', [text('snake_case_name')]],
    'a lone star stays text': ['2 * 3', [text('2 * 3')]],
    'escapes are literal': ['\\*not em\\*', [text('*not em*')]],
    'entities decode': ['fish &amp; chips', [text('fish & chips')]],
    'raw html stays text': ['a <b>b</b>', [text('a <b>b</b>')]],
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
    'an image becomes a link to it': [
      '![chart](https://a.b/c.png)',
      [{ type: 'link', href: 'https://a.b/c.png', children: [text('chart')] }],
    ],
  };
  for (const [name, [input, expected]] of Object.entries(cases)) {
    test(name, () => {
      expect(inline(input)).toEqual(expected);
    });
  }
});

describe('unsafe links keep only their label', () => {
  const cases: Record<string, string> = {
    javascript: '[x](javascript:alert(1))',
    data: '[x](data:text/html,hi)',
    'protocol-relative': '[x](//evil.test)',
    'backslash path': '[x](/\\evil.test)',
    vbscript: '[x](vbscript:msgbox)',
    'image with javascript': '![x](javascript:alert(1))',
  };
  for (const [name, input] of Object.entries(cases)) {
    test(name, () => {
      expect(inline(input)).toEqual([text('x')]);
    });
  }
});

describe('blocks', () => {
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
        loose: false,
        items: [
          { checked: null, children: [paragraph(text('one'))] },
          {
            checked: null,
            children: [
              paragraph(text('two')),
              {
                type: 'list',
                ordered: true,
                start: 1,
                loose: false,
                items: [
                  { checked: null, children: [paragraph(text('a'))] },
                  { checked: null, children: [paragraph(text('b'))] },
                ],
              },
            ],
          },
          { checked: null, children: [paragraph(text('three'))] },
        ],
      },
    ]);
  });

  test('ordered list keeps its start number', () => {
    const [list] = parseMarkdown('3. c\n4. d');
    expect(list).toMatchObject({ type: 'list', ordered: true, start: 3 });
  });

  test('loose list items separated by blank lines stay one loose list', () => {
    const blocks = parseMarkdown('- a\n\n- b');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: 'list', loose: true });
  });

  test('task items carry their state', () => {
    const [list] = parseMarkdown('- [x] done\n- [ ] todo\n- plain');
    expect(list).toMatchObject({
      type: 'list',
      items: [
        { checked: true, children: [paragraph(text('done'))] },
        { checked: false, children: [paragraph(text('todo'))] },
        { checked: null, children: [paragraph(text('plain'))] },
      ],
    });
  });

  test('fenced code is kept verbatim with its language', () => {
    expect(parseMarkdown('```ts\nconst a = **1** & <b>;\n```\nafter')).toEqual([
      { type: 'code', lang: 'ts', text: 'const a = **1** & <b>;' },
      paragraph(text('after')),
    ]);
  });

  test('an unclosed fence runs to the end', () => {
    expect(parseMarkdown('```\nopen')).toEqual([{ type: 'code', lang: '', text: 'open' }]);
  });

  test('block quotes parse their content', () => {
    expect(parseMarkdown('> quoted\n> **line**')).toEqual([
      { type: 'quote', children: [paragraph(text('quoted '), { type: 'strong', children: [text('line')] })] },
    ]);
  });

  test('tables keep alignment and cell markup', () => {
    expect(parseMarkdown('| a | b |\n|:--|--:|\n| **x** | 2 |')).toEqual([
      {
        type: 'table',
        align: ['left', 'right'],
        header: [[text('a')], [text('b')]],
        rows: [[[{ type: 'strong', children: [text('x')] }], [text('2')]]],
      },
    ]);
  });

  test('deep nesting is bounded', () => {
    const deep = `${'> '.repeat(40)}x`;
    expect(() => parseMarkdown(deep)).not.toThrow();
  });
});

describe('linkTarget', () => {
  const cases: Record<string, [string, ReturnType<typeof linkTarget>]> = {
    https: ['https://a.b', { kind: 'web', href: 'https://a.b' }],
    mailto: ['mailto:me@a.b', { kind: 'web', href: 'mailto:me@a.b' }],
    'app path': ['/threads/1', { kind: 'app', path: '/threads/1' }],
    'protocol-relative': ['//evil.com', null],
    'backslash path': ['/\\evil.com', null],
    'tab before the second slash': ['/\t/evil.com', null],
    'newline before the second slash': ['/\n/evil.com', null],
    'tab before a backslash': ['/\t\\evil.com', null],
    'app path with query and hash': ['/inbox?x=1#top', { kind: 'app', path: '/inbox?x=1#top' }],
    'app path with dot segments is normalised': ['/threads/../inbox', { kind: 'app', path: '/inbox' }],
    javascript: ['javascript:alert(1)', null],
    'mixed-case javascript': [' JavaScript:alert(1)', null],
    data: ['data:text/html,x', null],
    anchor: ['#top', null],
    relative: ['notes.md', null],
  };
  for (const [name, [input, expected]] of Object.entries(cases)) {
    test(name, () => expect(linkTarget(input)).toEqual(expected));
  }

  test('safeHref returns the usable href', () => {
    expect(safeHref('/inbox')).toBe('/inbox');
    expect(safeHref('javascript:alert(1)')).toBeNull();
  });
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

test('tableMarkdown turns a parsed table back into plain markdown', () => {
  const [table] = parseMarkdown('| Step | Time |\n| :--- | ---: |\n| **Prep** | 10 min |\n| a \\| b | 2 |\n');
  if (table?.type !== 'table') throw new Error('expected a table');
  expect(tableMarkdown(table)).toBe('| Step | Time |\n| :--- | ---: |\n| Prep | 10 min |\n| a \\| b | 2 |');
});
