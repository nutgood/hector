const BLOCK_SIZE = 512;
const NUL = String.fromCharCode(0);

export interface TarEntry {
  name: string;
  content: string;
  mtimeSec: number;
}

function ascii(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function octalField(value: number, size: number): string {
  return value.toString(8).padStart(size - 1, '0') + NUL;
}

function header(entry: TarEntry, data: Uint8Array): Uint8Array {
  const block = new Uint8Array(BLOCK_SIZE);
  block.set(ascii(entry.name), 0);
  block.set(ascii(`0000644${NUL}`), 100);
  block.set(ascii(octalField(0, 8)), 108);
  block.set(ascii(octalField(0, 8)), 116);
  block.set(ascii(octalField(data.length, 12)), 124);
  block.set(ascii(octalField(Math.max(0, Math.floor(entry.mtimeSec)), 12)), 136);
  block.set(ascii('        '), 148);
  block[156] = 0x30;
  block.set(ascii(`ustar${NUL}00`), 257);
  let sum = 0;
  for (const byte of block) {
    sum += byte;
  }
  block.set(ascii(`${sum.toString(8).padStart(6, '0')}${NUL} `), 148);
  return block;
}

export function buildTar(entries: TarEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const entry of entries) {
    const data = ascii(entry.content);
    parts.push(header(entry, data), data);
    const padding = (BLOCK_SIZE - (data.length % BLOCK_SIZE)) % BLOCK_SIZE;
    if (padding > 0) {
      parts.push(new Uint8Array(padding));
    }
  }
  parts.push(new Uint8Array(BLOCK_SIZE * 2));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
