const BLOCK_SIZE = 512;
const NUL = String.fromCharCode(0);
const REGULAR_TYPEFLAG = 0x30;
const PAX_TYPEFLAG = 0x78;
const PAX_HEADER_NAME = '././@PaxHeader';
const NAME_FIELD_BYTES = 100;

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

function truncateName(name: string): string {
  const bytes = ascii(name);
  if (bytes.length <= NAME_FIELD_BYTES - 1) {
    return name;
  }
  let end = NAME_FIELD_BYTES - 1;
  let byte = bytes[end];
  while (end > 0 && byte !== undefined && (byte & 0xc0) === 0x80) {
    end -= 1;
    byte = bytes[end];
  }
  return new TextDecoder().decode(bytes.subarray(0, end));
}

function paxPathRecord(name: string): Uint8Array {
  const body = `path=${name}\n`;
  const bodyBytes = ascii(body).length;
  for (let digits = 1; digits <= 4; digits += 1) {
    const total = bodyBytes + digits + 1;
    if (String(total).length === digits) {
      return ascii(`${total} ${body}`);
    }
  }
  throw new Error('Memory file path is too long to record in a pax header');
}

function headerBlock(name: string, size: number, mtimeSec: number, typeflag: number): Uint8Array {
  const block = new Uint8Array(BLOCK_SIZE);
  block.set(ascii(name), 0);
  block.set(ascii(`0000644${NUL}`), 100);
  block.set(ascii(octalField(0, 8)), 108);
  block.set(ascii(octalField(0, 8)), 116);
  block.set(ascii(octalField(size, 12)), 124);
  block.set(ascii(octalField(Math.max(0, Math.floor(mtimeSec)), 12)), 136);
  block.set(ascii('        '), 148);
  block[156] = typeflag;
  block.set(ascii(`ustar${NUL}00`), 257);
  let sum = 0;
  for (const byte of block) {
    sum += byte;
  }
  block.set(ascii(`${sum.toString(8).padStart(6, '0')}${NUL} `), 148);
  return block;
}

function padded(data: Uint8Array): Uint8Array[] {
  const parts = [data];
  const padding = (BLOCK_SIZE - (data.length % BLOCK_SIZE)) % BLOCK_SIZE;
  if (padding > 0) {
    parts.push(new Uint8Array(padding));
  }
  return parts;
}

function entryBlocks(entry: TarEntry): Uint8Array[] {
  const data = ascii(entry.content);
  if (ascii(entry.name).length <= NAME_FIELD_BYTES) {
    return [headerBlock(entry.name, data.length, entry.mtimeSec, REGULAR_TYPEFLAG), ...padded(data)];
  }
  const record = paxPathRecord(entry.name);
  return [
    headerBlock(PAX_HEADER_NAME, record.length, entry.mtimeSec, PAX_TYPEFLAG),
    ...padded(record),
    headerBlock(truncateName(entry.name), data.length, entry.mtimeSec, REGULAR_TYPEFLAG),
    ...padded(data),
  ];
}

export function buildTar(entries: TarEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const entry of entries) {
    parts.push(...entryBlocks(entry));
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
