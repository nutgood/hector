import type { Logger } from 'pino';
import { pino } from 'pino';
import type { Config } from './config';

export type { Logger };

export interface LogSink {
  write(line: string): void;
}

const redactedPaths = [
  'authorization',
  'cookie',
  'token',
  'accessToken',
  'refreshToken',
  'code',
  '*.authorization',
  '*.cookie',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.code',
  'headers.authorization',
  'headers.cookie',
  'headers["set-cookie"]',
  '*.headers.authorization',
  '*.headers.cookie',
  '*.headers["set-cookie"]',
];

const levelLabels: Record<number, string> = {
  10: 'TRACE',
  20: 'DEBUG',
  30: 'INFO',
  40: 'WARN',
  50: 'ERROR',
  60: 'FATAL',
};

export function createLogger(config: Pick<Config, 'logLevel' | 'logFormat'>, sink?: LogSink): Logger {
  const emit = (line: string): void => {
    const output = config.logFormat === 'pretty' ? formatPretty(line) : line;
    if (sink === undefined) {
      process.stdout.write(output);
    } else {
      sink.write(output);
    }
  };
  return pino(
    {
      level: config.logLevel,
      base: undefined,
      timestamp: pino.stdTimeFunctions.isoTime,
      messageKey: 'msg',
      redact: { paths: redactedPaths, censor: '[redacted]' },
    },
    { write: emit },
  );
}

function formatPretty(line: string): string {
  let record: Record<string, unknown>;
  try {
    record = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return line;
  }
  const level = typeof record.level === 'number' ? (levelLabels[record.level] ?? String(record.level)) : '?';
  const parts = [String(record.time ?? ''), level, String(record.msg ?? '')];
  for (const [key, value] of Object.entries(record)) {
    if (key === 'level' || key === 'time' || key === 'msg') continue;
    parts.push(`${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`);
  }
  return `${parts.join(' ')}\n`;
}
