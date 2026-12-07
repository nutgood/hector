export interface Cidr {
  family: 4 | 6;
  bytes: Uint8Array;
  prefix: number;
}

export function parseIp(ip: string): { family: 4 | 6; bytes: Uint8Array } | null {
  if (ip.includes(':')) return parseIpv6(ip);
  const bytes = parseIpv4Bytes(ip);
  return bytes === null ? null : { family: 4, bytes };
}

export function parseCidr(cidr: string): Cidr | null {
  const slash = cidr.indexOf('/');
  const address = slash === -1 ? cidr : cidr.slice(0, slash);
  const ip = parseIp(address);
  if (ip === null) return null;
  const max = ip.family === 4 ? 32 : 128;
  if (slash === -1) return { family: ip.family, bytes: ip.bytes, prefix: max };
  const text = cidr.slice(slash + 1);
  if (!/^(0|[1-9][0-9]*)$/.test(text)) return null;
  const prefix = Number(text);
  if (ip.family === 4 && address.includes(':')) {
    if (prefix < 96 || prefix > 128) return null;
    return { family: 4, bytes: ip.bytes, prefix: prefix - 96 };
  }
  if (prefix > max) return null;
  return { family: ip.family, bytes: ip.bytes, prefix };
}

export function cidrContains(cidr: Cidr, ip: string): boolean {
  const parsed = parseIp(ip);
  if (parsed === null || parsed.family !== cidr.family) return false;
  for (let bit = 0; bit < cidr.prefix; bit += 8) {
    const remaining = cidr.prefix - bit;
    const mask = remaining >= 8 ? 0xff : (0xff << (8 - remaining)) & 0xff;
    const index = bit / 8;
    const left = cidr.bytes[index];
    const right = parsed.bytes[index];
    if (left === undefined || right === undefined) return false;
    if ((left & mask) !== (right & mask)) return false;
  }
  return true;
}

function parseIpv4Bytes(value: string): Uint8Array | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    octets.push(Number(part));
  }
  if (octets.some((octet) => octet > 255)) return null;
  return Uint8Array.from(octets);
}

function parseIpv6(value: string): { family: 4 | 6; bytes: Uint8Array } | null {
  const percent = value.indexOf('%');
  const body = percent === -1 ? value : value.slice(0, percent);
  if (percent !== -1 && percent === value.length - 1) return null;
  const compression = body.indexOf('::');
  let head: string[];
  let tail: string[];
  if (compression === -1) {
    head = body.split(':');
    tail = [];
  } else {
    if (body.indexOf('::', compression + 1) !== -1) return null;
    head = compression === 0 ? [] : body.slice(0, compression).split(':');
    tail = compression + 2 === body.length ? [] : body.slice(compression + 2).split(':');
  }
  const endsWithCompression = compression !== -1 && compression + 2 === body.length;
  const headBytes = parseGroups(head, tail.length === 0 && !endsWithCompression);
  if (headBytes === null) return null;
  const tailBytes = parseGroups(tail, true);
  if (tailBytes === null) return null;
  const groups = (headBytes.length + tailBytes.length) / 2;
  let bytes: Uint8Array;
  if (compression === -1) {
    if (groups !== 8) return null;
    bytes = concatBytes(headBytes, tailBytes);
  } else {
    if (groups > 7) return null;
    bytes = concatBytes(headBytes, new Uint8Array((8 - groups) * 2), tailBytes);
  }
  if (isIpv4Mapped(bytes)) return { family: 4, bytes: bytes.slice(12) };
  return { family: 6, bytes };
}

function parseGroups(items: string[], allowDottedTail: boolean): Uint8Array | null {
  const bytes: number[] = [];
  for (const [index, item] of items.entries()) {
    if (item === '') return null;
    if (item.includes('.')) {
      if (!allowDottedTail || index !== items.length - 1) return null;
      const v4 = parseIpv4Bytes(item);
      if (v4 === null) return null;
      for (const byte of v4) bytes.push(byte);
      continue;
    }
    if (!/^[0-9a-fA-F]{1,4}$/.test(item)) return null;
    const value = Number.parseInt(item, 16);
    bytes.push(value >> 8, value & 0xff);
  }
  return Uint8Array.from(bytes);
}

function isIpv4Mapped(bytes: Uint8Array): boolean {
  for (let index = 0; index < 10; index++) {
    if (bytes[index] !== 0) return false;
  }
  return bytes[10] === 0xff && bytes[11] === 0xff;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, array) => sum + array.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const array of arrays) {
    out.set(array, offset);
    offset += array.length;
  }
  return out;
}
