import { expect, test } from 'bun:test';
import { type Block, type Inline, parseInline, parseMarkdown, safeHref } from './memory-markdown';

const text = (value: string): Inline => ({ kind: 'text', text: value });

const inlineCases: Record<string, [string, Inline[]]> = {
  plain: ['hello world', [text('hello world')]],
  strong: ['a **bold** b', [text('a '), { kind: 'strong', children: [text('bold')] }, text(' b')]],
  emphasis: ['an *aside*', [text('an '), { kind: 'em', children: [text('aside')] }]],
  'snake_case stays text': ['use snake_case_names', [text('use snake_case_names')]],
  code: ['run `ls -la` now', [text('run '), { kind: 'code', text: 'ls -la' }, text(' now')]],
  link: [
    'see [docs](https://example.com/a)',
    [text('see '), { kind: 'link', href: 'https://example.com/a', children: [text('docs')] }],
  ],
  'unsafe link keeps the label only': ['[x](javascript:alert(1))', [text('x)')]],
  'bare url': [
    'go to https://example.com.',
    [text('go to '), { kind: 'link', href: 'https://example.com', children: [text('https://example.com')] }, text('.')],
  ],
  'lone star': ['2 * 3', [text('2 * 3')]],
  escape: ['\\*not em\\*', [text('*not em*')]],
};

for (const [name, [input, expected]] of Object.entries(inlineCases)) {
  test(`inline: ${name}`, () => {
    expect(parseInline(input)).toEqual(expected);
  });
}

test('blocks: headings, lists, tasks, code, quote and rule', () => {
  const source = [
    '# About',
    '',
    'Lives in **Lyon**.',
    'Works remotely.',
    '',
    '- coffee',
    '  - flat white',
    '- [x] done',
    '',
    '2. second',
    '3. third',
    '',
    '```ts',
    'const a = 1;',
    '```',
    '> quoted',
    '> more',
    '',
    '---',
  ].join('\n');
  const expected: Block[] = [
    { kind: 'heading', level: 1, content: [text('About')] },
    {
      kind: 'paragraph',
      content: [text('Lives in '), { kind: 'strong', children: [text('Lyon')] }, text('. Works remotely.')],
    },
    {
      kind: 'list',
      ordered: false,
      start: 1,
      items: [
        { depth: 0, checked: null, content: [text('coffee')] },
        { depth: 1, checked: null, content: [text('flat white')] },
        { depth: 0, checked: true, content: [text('done')] },
      ],
    },
    {
      kind: 'list',
      ordered: true,
      start: 2,
      items: [
        { depth: 0, checked: null, content: [text('second')] },
        { depth: 0, checked: null, content: [text('third')] },
      ],
    },
    { kind: 'code', lang: 'ts', text: 'const a = 1;' },
    { kind: 'quote', content: [text('quoted more')] },
    { kind: 'rule' },
  ];
  expect(parseMarkdown(source)).toEqual(expected);
});

test('blocks: an unclosed fence runs to the end', () => {
  expect(parseMarkdown('```\nopen')).toEqual([{ kind: 'code', lang: '', text: 'open' }]);
});

const hrefCases: Record<string, [string, string | null]> = {
  https: ['https://a.test', 'https://a.test'],
  mailto: ['mailto:a@b.test', 'mailto:a@b.test'],
  relative: ['/inbox', '/inbox'],
  'protocol-relative': ['//evil.test', null],
  javascript: ['javascript:alert(1)', null],
  data: ['data:text/html,x', null],
};

for (const [name, [input, expected]] of Object.entries(hrefCases)) {
  test(`safeHref: ${name}`, () => {
    expect(safeHref(input)).toBe(expected);
  });
}
