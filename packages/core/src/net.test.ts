import { expect, test } from 'bun:test';
import { type Cidr, cidrContains, parseCidr, parseIp } from './net';

const v4Valid: [string, number[]][] = [
  ['0.0.0.0', [0, 0, 0, 0]],
  ['10.0.0.1', [10, 0, 0, 1]],
  ['192.168.1.128', [192, 168, 1, 128]],
  ['255.255.255.255', [255, 255, 255, 255]],
];

const v4Invalid = [
  '256.1.1.1',
  '1.2.3',
  '01.2.3.4',
  '1.2.3.4.5',
  '',
  '1.',
  '1.2.3.4 ',
  '+1.2.3.4',
  '1.2.3.-4',
  'abcdef',
];

const v6Valid: [string, number[]][] = [
  ['::1', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]],
  ['::', new Array(16).fill(0)],
  ['2001:db8::1', [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]],
  ['2001:DB8::1', [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]],
  ['2001:0db8:0000:0000:0000:0000:0000:0001', [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]],
  ['fe80::1%eth0', [0xfe, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]],
  ['1:2:3:4:5:6:7:8', [0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8]],
  ['::1.2.3.4', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]],
];

const v6Invalid = [
  '1:::2',
  '12345::',
  '1:2:3:4:5:6:7:8:9',
  '2001:db8::1::2',
  'gggg::1',
  ':1:2:3:4:5:6:7:8',
  '1:2:3:4:5:6:7:8:',
  '::ffff:1.2.3',
  ':::',
  '1.2.3.4::',
  ':',
];

for (const [input, bytes] of v4Valid) {
  test(`parseIp accepts IPv4 ${input}`, () => {
    const result = parseIp(input);
    expect(result?.family).toBe(4);
    expect(Array.from(result?.bytes ?? [])).toEqual(bytes);
  });
}

for (const input of v4Invalid) {
  test(`parseIp rejects IPv4 ${JSON.stringify(input)}`, () => {
    expect(parseIp(input)).toBeNull();
  });
}

for (const [input, bytes] of v6Valid) {
  test(`parseIp accepts IPv6 ${input}`, () => {
    const result = parseIp(input);
    expect(result?.family).toBe(6);
    expect(Array.from(result?.bytes ?? [])).toEqual(bytes);
  });
}

for (const input of v6Invalid) {
  test(`parseIp rejects IPv6 ${input}`, () => {
    expect(parseIp(input)).toBeNull();
  });
}

test('parseIp normalizes IPv4-mapped IPv6 to family 4', () => {
  const result = parseIp('::ffff:10.0.0.1');
  expect(result?.family).toBe(4);
  expect(Array.from(result?.bytes ?? [])).toEqual([10, 0, 0, 1]);
});

test('parseIp strips zone without changing bytes', () => {
  const zoned = parseIp('fe80::1%eth0');
  const plain = parseIp('fe80::1');
  expect(Array.from(zoned?.bytes ?? [])).toEqual(Array.from(plain?.bytes ?? []));
});

const cidrCases: [string, { family: 4 | 6; prefix: number } | null][] = [
  ['10.0.0.0/0', { family: 4, prefix: 0 }],
  ['10.0.0.0/8', { family: 4, prefix: 8 }],
  ['10.0.0.0/32', { family: 4, prefix: 32 }],
  ['10.0.0.0/33', null],
  ['2001:db8::/128', { family: 6, prefix: 128 }],
  ['2001:db8::/129', null],
  ['10.0.0.1', { family: 4, prefix: 32 }],
  ['2001:db8::1', { family: 6, prefix: 128 }],
  ['::ffff:10.0.0.1/128', { family: 4, prefix: 32 }],
  ['::ffff:10.0.0.1/32', null],
  ['::ffff:10.0.0.1', { family: 4, prefix: 32 }],
  ['::ffff:0:0/96', { family: 4, prefix: 0 }],
  ['::ffff:10.0.0.0/104', { family: 4, prefix: 8 }],
  ['::ffff:10.0.0.0/95', null],
  ['::ffff:10.0.0.1/129', null],
  ['10.0.0.0/8/8', null],
  ['10.0.0.0/x', null],
  ['10.0.0.0/', null],
  ['10.0.0.0/08', null],
  ['/8', null],
  ['', null],
];

for (const [input, expected] of cidrCases) {
  test(`parseCidr ${JSON.stringify(input)}`, () => {
    const result = parseCidr(input);
    if (expected === null) {
      expect(result).toBeNull();
    } else {
      expect(result?.family).toBe(expected.family);
      expect(result?.prefix).toBe(expected.prefix);
    }
  });
}

const containsCases: [string, string, boolean][] = [
  ['10.0.0.0/8', '10.255.255.255', true],
  ['10.0.0.0/8', '11.0.0.0', false],
  ['10.0.0.0/8', '9.255.255.255', false],
  ['192.168.1.128/25', '192.168.1.128', true],
  ['192.168.1.128/25', '192.168.1.255', true],
  ['192.168.1.128/25', '192.168.1.127', false],
  ['2001:db8::/32', '2001:db8:ffff::1', true],
  ['2001:db8::/32', '2001:db9::1', false],
  ['2001:db8::/32', '10.0.0.1', false],
  ['10.0.0.0/8', '::1', false],
  ['10.0.0.0/8', 'not-an-ip', false],
  ['10.0.0.0/8', '::ffff:10.1.2.3', true],
  ['0.0.0.0/0', '8.8.8.8', true],
  ['1.2.3.4/32', '1.2.3.4', true],
  ['1.2.3.4/32', '1.2.3.5', false],
  ['::/0', '::1', true],
  ['::ffff:0:0/96', '1.2.3.4', true],
  ['::ffff:0:0/96', '::ffff:1.2.3.4', true],
  ['::ffff:10.0.0.0/104', '10.9.9.9', true],
  ['::ffff:10.0.0.0/104', '11.0.0.1', false],
];

for (const [cidr, ip, expected] of containsCases) {
  test(`cidrContains ${cidr} vs ${ip} is ${expected}`, () => {
    const parsed = parseCidr(cidr) as Cidr;
    expect(cidrContains(parsed, ip)).toBe(expected);
  });
}
