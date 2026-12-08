import type { Duplex } from 'node:stream';

const RECORD_HEADER_BYTES = 5;
const MAX_RECORD_PAYLOAD_BYTES = 16 * 1024;
export const MAX_CLIENT_HELLO_BYTES = RECORD_HEADER_BYTES + MAX_RECORD_PAYLOAD_BYTES;
const HANDSHAKE_RECORD = 0x16;
const CLIENT_HELLO = 0x01;
const SERVER_NAME_EXTENSION = 0x0000;
const HOST_NAME = 0x00;
const HOST_NAME_PATTERN = /^[A-Za-z0-9.-]{1,253}$/;

export type ClientHello = { kind: 'incomplete' } | { kind: 'invalid' } | { kind: 'hello'; serverName: string | null };

const INCOMPLETE: ClientHello = { kind: 'incomplete' };
const INVALID: ClientHello = { kind: 'invalid' };

class MalformedHello extends Error {}

function reader(bytes: Uint8Array) {
  let offset = 0;
  const take = (length: number): Uint8Array => {
    if (offset + length > bytes.length) throw new MalformedHello();
    const slice = bytes.subarray(offset, offset + length);
    offset += length;
    return slice;
  };
  const uint = (length: number): number => take(length).reduce((value, byte) => value * 256 + byte, 0);
  return {
    take,
    u8: () => uint(1),
    u16: () => uint(2),
    u24: () => uint(3),
    remaining: () => bytes.length - offset,
  };
}

function serverNameOf(fragment: Uint8Array): string | null {
  const record = reader(fragment);
  if (record.u8() !== CLIENT_HELLO) throw new MalformedHello();
  const hello = reader(record.take(record.u24()));
  hello.take(2 + 32);
  hello.take(hello.u8());
  hello.take(hello.u16());
  hello.take(hello.u8());
  if (hello.remaining() === 0) return null;
  const extensions = reader(hello.take(hello.u16()));
  while (extensions.remaining() > 0) {
    const type = extensions.u16();
    const extension = reader(extensions.take(extensions.u16()));
    if (type !== SERVER_NAME_EXTENSION) continue;
    const names = reader(extension.take(extension.u16()));
    while (names.remaining() > 0) {
      const nameType = names.u8();
      const name = Buffer.from(names.take(names.u16())).toString('latin1');
      if (nameType !== HOST_NAME) continue;
      if (!HOST_NAME_PATTERN.test(name)) throw new MalformedHello();
      return name;
    }
    return null;
  }
  return null;
}

export function parseClientHello(data: Uint8Array): ClientHello {
  if (data.length > 0 && data[0] !== HANDSHAKE_RECORD) return INVALID;
  if (data.length > 1 && data[1] !== 0x03) return INVALID;
  if (data.length < RECORD_HEADER_BYTES) return INCOMPLETE;
  const length = (data[3] ?? 0) * 256 + (data[4] ?? 0);
  if (length === 0 || length > MAX_RECORD_PAYLOAD_BYTES) return INVALID;
  if (data.length < RECORD_HEADER_BYTES + length) return INCOMPLETE;
  try {
    return {
      kind: 'hello',
      serverName: serverNameOf(data.subarray(RECORD_HEADER_BYTES, RECORD_HEADER_BYTES + length)),
    };
  } catch {
    return INVALID;
  }
}

export interface BufferedHello {
  bytes: Buffer;
  serverName: string | null;
}

export function readClientHello(socket: Duplex, head: Buffer, timeoutMs: number): Promise<BufferedHello | null> {
  return new Promise((resolve) => {
    let buffered = head;
    let done = false;
    const finish = (result: BufferedHello | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.pause();
      socket.off('data', onData);
      socket.off('close', onClose);
      socket.off('end', onClose);
      resolve(result);
    };
    const settle = (): boolean => {
      const parsed = parseClientHello(buffered);
      if (parsed.kind === 'incomplete' && buffered.length < MAX_CLIENT_HELLO_BYTES) return false;
      finish(parsed.kind === 'hello' ? { bytes: buffered, serverName: parsed.serverName } : null);
      return true;
    };
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk]);
      settle();
    };
    const onClose = (): void => finish(null);
    const timer = setTimeout(() => finish(null), timeoutMs);
    if (settle()) return;
    socket.on('data', onData);
    socket.once('close', onClose);
    socket.once('end', onClose);
  });
}
