import { expect, test } from 'bun:test';
import { loadConfig } from '@hector/core';
import { runPushCommand } from './push';

function run(argv: string[]): { code: number; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const code = runPushCommand(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err };
}

test('vapid-keys prints a key pair that loadConfig accepts', () => {
  const result = run(['vapid-keys']);
  expect(result.code).toBe(0);
  const env = Object.fromEntries(result.out.map((line) => line.split('=', 2)));
  const config = loadConfig({ HECTOR_PUBLIC_URL: 'https://hector.example.com', ...env });
  expect(config.push.vapid?.publicKey).toBe(env.HECTOR_VAPID_PUBLIC_KEY);
  expect(config.push.vapid?.privateKey).toBe(env.HECTOR_VAPID_PRIVATE_KEY);
});

const usageCases: Record<string, string[]> = {
  'no subcommand': [],
  'unknown subcommand': ['keys'],
  'extra arguments': ['vapid-keys', '--force'],
};

for (const [name, argv] of Object.entries(usageCases)) {
  test(`push command rejects ${name}`, () => {
    const result = run(argv);
    expect(result.code).toBe(2);
    expect(result.out).toEqual([]);
    expect(result.err[0]).toContain('usage:');
  });
}
