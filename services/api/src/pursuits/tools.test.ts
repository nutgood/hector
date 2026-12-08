import { expect, test } from 'bun:test';
import { attachmentMediaType } from './tools';

const text = new TextEncoder().encode('a,b\n1,2\n');
const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00]);

const cases: Record<string, { name: string; bytes: Uint8Array; mediaType: string | null }> = {
  'a png': { name: 'chart.png', bytes: binary, mediaType: 'image/png' },
  'an upper-case jpeg': { name: 'PHOTO.JPEG', bytes: binary, mediaType: 'image/jpeg' },
  'a pdf': { name: 'report.pdf', bytes: binary, mediaType: 'application/pdf' },
  markdown: { name: 'notes.md', bytes: text, mediaType: 'text/markdown' },
  csv: { name: 'data.csv', bytes: text, mediaType: 'text/csv' },
  'other text': { name: 'script.py', bytes: text, mediaType: 'text/plain' },
  'no extension, text': { name: 'README', bytes: text, mediaType: 'text/plain' },
  'svg is plain text, never an image': { name: 'logo.svg', bytes: text, mediaType: 'text/plain' },
  'binary that is not an image or pdf': { name: 'archive.zip', bytes: binary, mediaType: null },
  'binary named like text': { name: 'notes.txt', bytes: binary, mediaType: null },
};

for (const [name, tc] of Object.entries(cases)) {
  test(`attachmentMediaType: ${name}`, () => {
    expect(attachmentMediaType(tc.name, tc.bytes)).toBe(tc.mediaType);
  });
}
