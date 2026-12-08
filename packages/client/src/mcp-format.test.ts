import { expect, test } from 'bun:test';
import type { McpServerSettings } from '@hector/protocol';
import { keptServers, parseHeaderLines, removeServer, toggleTrusted, upsertServer } from './mcp-format';

const servers: McpServerSettings[] = [
  { name: 'notes', url: 'https://notes.test/mcp', allowPrivate: false, hasHeaders: true },
  { name: 'home', url: 'http://10.0.0.2/mcp', allowPrivate: true, hasHeaders: false },
];

test('parseHeaderLines splits name: value lines and reports bad ones', () => {
  expect(parseHeaderLines('Authorization: Bearer x:y\n\n X-Team :  ops \nnot a header\nBad Name: v')).toEqual({
    headers: { Authorization: 'Bearer x:y', 'X-Team': 'ops' },
    invalid: ['not a header', 'Bad Name: v'],
  });
});

test('keptServers drops headers so the server keeps the stored ones', () => {
  expect(keptServers(servers)).toEqual([
    { name: 'notes', url: 'https://notes.test/mcp', allowPrivate: false },
    { name: 'home', url: 'http://10.0.0.2/mcp', allowPrivate: true },
  ]);
});

test('upsertServer replaces by name and appends new servers', () => {
  const next = { name: 'notes', url: 'https://notes.test/v2', headers: { A: 'b' } };
  expect(upsertServer(servers, next).map((server) => server.url)).toEqual([
    'http://10.0.0.2/mcp',
    'https://notes.test/v2',
  ]);
  expect(removeServer(servers, 'home').map((server) => server.name)).toEqual(['notes']);
});

test('toggleTrusted adds and removes once', () => {
  expect(toggleTrusted(['a'], 'b', true)).toEqual(['a', 'b']);
  expect(toggleTrusted(['a', 'b'], 'a', false)).toEqual(['b']);
  expect(toggleTrusted(['a'], 'a', true)).toEqual(['a']);
});
