import { describe, expect, test } from 'bun:test';
import { chunkMarkdown } from './chunk';

const a500 = 'a'.repeat(500);
const b250 = 'b'.repeat(250);
const c200 = 'c'.repeat(200);
const p300 = 'p'.repeat(300);
const huge = 'x'.repeat(1500);

interface Case {
  content: string;
  expected: string[];
}

const cases: Record<string, Case> = {
  'empty content produces no chunks': { content: '', expected: [] },
  'blank content produces no chunks': { content: '\n\n   \n', expected: [] },
  'a small paragraph is one chunk': { content: 'just some prose', expected: ['just some prose'] },
  'each heading starts a chunk': {
    content: '# About\nlikes trains\n\n## Trips\nwent to Rome\n',
    expected: ['# About\nlikes trains', '## Trips\nwent to Rome'],
  },
  'text before the first heading is its own chunk': {
    content: 'intro line\n\n# About\nbody',
    expected: ['intro line', '# About\nbody'],
  },
  'a leading blank line is dropped': {
    content: '\n\n# About\nbody',
    expected: ['# About\nbody'],
  },
  'a long section splits at paragraph boundaries': {
    content: `# Big\n${a500}\n\n${b250}\n\n${c200}`,
    expected: [`# Big\n${a500}\n\n${b250}`, c200],
  },
  'three medium paragraphs pack two per chunk': {
    content: `# H\n${p300}\n\n${p300}\n\n${p300}`,
    expected: [`# H\n${p300}\n\n${p300}`, p300],
  },
  'a single paragraph over the target stays one chunk': {
    content: huge,
    expected: [huge],
  },
  'several long sections chunk independently': {
    content: `# One\n${a500}\n\n${b250}\n\n# Two\nshort`,
    expected: [`# One\n${a500}\n\n${b250}`, '# Two\nshort'],
  },
};

describe('chunkMarkdown', () => {
  for (const [name, tc] of Object.entries(cases)) {
    test(name, () => {
      expect(chunkMarkdown(tc.content)).toEqual(tc.expected);
    });
  }

  test('chunks of the heading-split case keep their heading', () => {
    const chunks = chunkMarkdown('# Trip plan\nintro\n\n# Packing\nlist');
    expect(chunks.map((chunk) => chunk.split('\n')[0])).toEqual(['# Trip plan', '# Packing']);
  });
});
