import { expect, test } from 'bun:test';
import net from 'node:net';
import { PassThrough } from 'node:stream';
import tls from 'node:tls';
import { type ClientHello, MAX_CLIENT_HELLO_BYTES, parseClientHello, readClientHello } from './tls-sni';

async function realClientHello(servername: string): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.once('data', (data: Buffer) => {
        socket.destroy();
        server.close();
        resolve(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') return reject(new Error('no port'));
      tls.connect({ host: '127.0.0.1', port: address.port, servername }).on('error', () => undefined);
    });
  });
}

function u16(value: number): number[] {
  return [(value >> 8) & 0xff, value & 0xff];
}

function u24(value: number): number[] {
  return [(value >> 16) & 0xff, ...u16(value)];
}

function handBuiltHello(extensions: number[] | null): Buffer {
  const body = [
    0x03,
    0x03,
    ...new Array<number>(32).fill(7),
    0,
    ...u16(2),
    0x13,
    0x01,
    1,
    0,
    ...(extensions === null ? [] : [...u16(extensions.length), ...extensions]),
  ];
  const handshake = [0x01, ...u24(body.length), ...body];
  return Buffer.from([0x16, 0x03, 0x01, ...u16(handshake.length), ...handshake]);
}

function sniExtension(name: string, nameType = 0): number[] {
  const bytes = [...Buffer.from(name, 'latin1')];
  const entry = [nameType, ...u16(bytes.length), ...bytes];
  const list = [...u16(entry.length), ...entry];
  return [...u16(0), ...u16(list.length), ...list];
}

const otherExtension = [...u16(0x000a), ...u16(4), ...u16(2), ...u16(0x001d)];

const valid = await realClientHello('api.example.com');
const mismatched = await realClientHello('evil.example.net');

const cases: Record<string, { input: () => Uint8Array; want: ClientHello }> = {
  'a real client hello': { input: () => valid, want: { kind: 'hello', serverName: 'api.example.com' } },
  'a real client hello naming another host': {
    input: () => mismatched,
    want: { kind: 'hello', serverName: 'evil.example.net' },
  },
  'sni after another extension': {
    input: () => handBuiltHello([...otherExtension, ...sniExtension('caldav.fastmail.com')]),
    want: { kind: 'hello', serverName: 'caldav.fastmail.com' },
  },
  'no extensions': { input: () => handBuiltHello(null), want: { kind: 'hello', serverName: null } },
  'extensions without sni': { input: () => handBuiltHello(otherExtension), want: { kind: 'hello', serverName: null } },
  'only a non host_name entry': {
    input: () => handBuiltHello(sniExtension('api.example.com', 1)),
    want: { kind: 'hello', serverName: null },
  },
  'a server name with a forbidden character': {
    input: () => handBuiltHello(sniExtension('api.example.com\0.evil')),
    want: { kind: 'invalid' },
  },
  'an empty buffer': { input: () => new Uint8Array(), want: { kind: 'incomplete' } },
  'a partial record header': { input: () => valid.subarray(0, 3), want: { kind: 'incomplete' } },
  'a truncated record': { input: () => valid.subarray(0, valid.length - 10), want: { kind: 'incomplete' } },
  'plain http': { input: () => Buffer.from('GET / HTTP/1.1\r\n\r\n'), want: { kind: 'invalid' } },
  'a non-handshake record': {
    input: () => Buffer.from([0x17, 0x03, 0x03, 0x00, 0x01, 0x00]),
    want: { kind: 'invalid' },
  },
  'an oversized record length': { input: () => Buffer.from([0x16, 0x03, 0x01, 0xff, 0xff]), want: { kind: 'invalid' } },
  'a handshake longer than its record': {
    input: () => {
      const hello = Buffer.from(handBuiltHello(sniExtension('api.example.com')));
      hello[8] = 0xff;
      return hello;
    },
    want: { kind: 'invalid' },
  },
  'a server hello instead of a client hello': {
    input: () => {
      const hello = Buffer.from(handBuiltHello(null));
      hello[5] = 0x02;
      return hello;
    },
    want: { kind: 'invalid' },
  },
};

for (const [name, tc] of Object.entries(cases)) {
  test(`parseClientHello: ${name}`, () => {
    expect(parseClientHello(tc.input())).toEqual(tc.want);
  });
}

test('readClientHello gathers a hello split across chunks and keeps every byte', async () => {
  const socket = new PassThrough();
  const pending = readClientHello(socket, valid.subarray(0, 4), 1000);
  socket.write(valid.subarray(4, 100));
  socket.write(valid.subarray(100));
  const hello = await pending;
  expect(hello?.serverName).toBe('api.example.com');
  expect(hello?.bytes.equals(valid)).toBe(true);
});

test('readClientHello gives up on a silent client after the timeout', async () => {
  expect(await readClientHello(new PassThrough(), Buffer.alloc(0), 20)).toBeNull();
});

test('readClientHello refuses garbage and an endless record without waiting', async () => {
  expect(await readClientHello(new PassThrough(), Buffer.from('GET / HTTP/1.1\r\n'), 5000)).toBeNull();
  const socket = new PassThrough();
  const pending = readClientHello(socket, Buffer.alloc(0), 5000);
  socket.write(Buffer.from([0x16, 0x03, 0x01, 0x40, 0x00]));
  socket.write(Buffer.alloc(MAX_CLIENT_HELLO_BYTES));
  expect(await pending).toBeNull();
});

test('readClientHello stops when the client goes away', async () => {
  const socket = new PassThrough();
  const pending = readClientHello(socket, valid.subarray(0, 10), 5000);
  socket.end();
  expect(await pending).toBeNull();
});
