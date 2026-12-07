import { expect, test } from 'bun:test';
import { createLogger, type LogSink } from './logger';

function captureSink(): { lines: string[]; sink: LogSink } {
  const lines: string[] = [];
  return { lines, sink: { write: (line: string) => void lines.push(line) } };
}

function jsonRecord(line: string | undefined): Record<string, unknown> {
  expect(typeof line).toBe('string');
  return JSON.parse(line ?? '') as Record<string, unknown>;
}

test('json format writes parseable lines with msg and no base fields', () => {
  const { lines, sink } = captureSink();
  const logger = createLogger({ logLevel: 'info', logFormat: 'json' }, sink);
  logger.info({ requestId: 'r1' }, 'hello');
  expect(lines.length).toBe(1);
  const record = jsonRecord(lines[0]);
  expect(record.msg).toBe('hello');
  expect(record.level).toBe(30);
  expect(record.requestId).toBe('r1');
  expect(typeof record.time).toBe('string');
  expect(record.pid).toBeUndefined();
  expect(record.hostname).toBeUndefined();
  expect(lines[0]?.endsWith('\n')).toBeTrue();
});

test('json format redacts every configured secret path', () => {
  const { lines, sink } = captureSink();
  const logger = createLogger({ logLevel: 'info', logFormat: 'json' }, sink);
  logger.info(
    {
      token: 'tok',
      accessToken: 'at',
      refreshToken: 'rt',
      code: '123',
      authorization: 'Bearer top',
      cookie: 'sid=top',
      req: { headers: { authorization: 'Bearer x', cookie: 'sid=1' } },
      headers: { 'set-cookie': 'sid=1; HttpOnly' },
      user: { refreshToken: 'rt2' },
    },
    'secrets',
  );
  const record = jsonRecord(lines[0]);
  expect(record.token).toBe('[redacted]');
  expect(record.accessToken).toBe('[redacted]');
  expect(record.refreshToken).toBe('[redacted]');
  expect(record.code).toBe('[redacted]');
  expect(record.authorization).toBe('[redacted]');
  expect(record.cookie).toBe('[redacted]');
  const req = record.req as { headers: Record<string, string> };
  expect(req.headers.authorization).toBe('[redacted]');
  expect(req.headers.cookie).toBe('[redacted]');
  const headers = record.headers as Record<string, string>;
  expect(headers['set-cookie']).toBe('[redacted]');
  const user = record.user as Record<string, string>;
  expect(user.refreshToken).toBe('[redacted]');
});

test('pretty format writes one line with key=value pairs and redacts', () => {
  const { lines, sink } = captureSink();
  const logger = createLogger({ logLevel: 'info', logFormat: 'pretty' }, sink);
  logger.warn({ requestId: 'r1', count: 3, token: 'secret' }, 'did a thing');
  expect(lines.length).toBe(1);
  expect(lines[0]).toMatch(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z WARN did a thing requestId=r1 count=3 token=\[redacted\]\n$/,
  );
});

test('pretty format stringifies non-string values', () => {
  const { lines, sink } = captureSink();
  const logger = createLogger({ logLevel: 'info', logFormat: 'pretty' }, sink);
  logger.info({ ok: true, nested: { a: 1 } }, 'mixed');
  expect(lines[0]).toMatch(/Z INFO mixed ok=true nested=\{"a":1\}\n$/);
});

test('the level filter drops debug records at info', () => {
  const { lines, sink } = captureSink();
  const logger = createLogger({ logLevel: 'info', logFormat: 'json' }, sink);
  logger.debug({ token: 'x' }, 'hidden');
  logger.trace('also hidden');
  expect(lines.length).toBe(0);
  logger.info('visible');
  expect(lines.length).toBe(1);
});
