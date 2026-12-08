import { describe, expect, test } from 'bun:test';
import { buildTar, type TarEntry } from './tar';

interface ParsedEntry {
  name: string;
  content: string;
  headerName: string;
  typeflag: number;
}

function parseArchive(bytes: Uint8Array): ParsedEntry[] {
  const decoder = new TextDecoder();
  const entries: ParsedEntry[] = [];
  let pendingPath: string | undefined;
  let offset = 0;
  while (offset + 512 <= bytes.length) {
    const block = bytes.subarray(offset, offset + 512);
    if (block[0] === 0) {
      break;
    }
    const headerName = decoder.decode(block.subarray(0, 100)).split('\0')[0] ?? '';
    const size = parseInt(decoder.decode(block.subarray(124, 136)).trim(), 8);
    const typeflag = block[156] ?? 0;
    const data = bytes.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (typeflag === 0x78) {
      let cursor = 0;
      while (cursor < data.length) {
        const space = data.indexOf(0x20, cursor);
        const length = Number.parseInt(decoder.decode(data.subarray(cursor, space)), 10);
        const assignment = decoder.decode(data.subarray(space + 1, cursor + length - 1));
        const equals = assignment.indexOf('=');
        if (assignment.slice(0, equals) === 'path') {
          pendingPath = assignment.slice(equals + 1);
        }
        cursor += length;
      }
      continue;
    }
    entries.push({ name: pendingPath ?? headerName, content: decoder.decode(data), headerName, typeflag });
    pendingPath = undefined;
  }
  return entries;
}

function headerNameBytes(archive: Uint8Array, entryIndex: number): Uint8Array {
  let offset = 0;
  let seen = 0;
  while (offset + 512 <= archive.length) {
    const block = archive.subarray(offset, offset + 512);
    if (block[0] === 0) {
      break;
    }
    const size = parseInt(new TextDecoder().decode(block.subarray(124, 136)).trim(), 8);
    if (block[156] !== 0x78) {
      if (seen === entryIndex) {
        return block.subarray(0, 100);
      }
      seen += 1;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`no header for entry ${entryIndex}`);
}

describe('buildTar', () => {
  test('a name that fits the 100-byte field is written directly with no pax header', () => {
    const name = `${'n'.repeat(90)}.md`;
    const entries: TarEntry[] = [{ name, content: 'hi', mtimeSec: 10 }];
    const parsed = parseArchive(buildTar(entries));
    expect(parsed).toEqual([{ name, content: 'hi', headerName: name, typeflag: 0x30 }]);
  });

  test('a name over 100 bytes keeps its full path through a pax extended header', () => {
    const name = `personal/${'l'.repeat(120)}.md`;
    const entries: TarEntry[] = [{ name, content: '# Long\nkept', mtimeSec: 10 }];
    const archive = buildTar(entries);
    const parsed = parseArchive(archive);
    expect(parsed.length).toBe(1);
    expect(parsed[0]?.name).toBe(name);
    expect(parsed[0]?.content).toBe('# Long\nkept');
    expect(parsed[0]?.typeflag).toBe(0x30);
    expect(parsed[0]?.headerName).toBe(name.slice(0, 99));
  });

  test('a long multibyte name is truncated at a character boundary in the header field', () => {
    const name = `${'é'.repeat(60)}-trail.md`;
    const entries: TarEntry[] = [{ name, content: 'x', mtimeSec: 1 }];
    const archive = buildTar(entries);
    const parsed = parseArchive(archive);
    expect(parsed[0]?.name).toBe(name);
    const field = headerNameBytes(archive, 0);
    expect(new TextDecoder('utf-8', { fatal: true }).decode(field).split('\0')[0]).toBe(parsed[0]?.headerName);
    expect(field[99]).toBe(0);
  });

  test('multiple entries keep their data and order with one long name in the middle', () => {
    const long = `${'m'.repeat(120)}.md`;
    const entries: TarEntry[] = [
      { name: 'first.md', content: 'one', mtimeSec: 1 },
      { name: long, content: 'two'.repeat(600), mtimeSec: 2 },
      { name: 'last.md', content: 'three', mtimeSec: 3 },
    ];
    const parsed = parseArchive(buildTar(entries));
    expect(parsed.map((entry) => [entry.name, entry.content])).toEqual([
      ['first.md', 'one'],
      [long, 'two'.repeat(600)],
      ['last.md', 'three'],
    ]);
  });
});
