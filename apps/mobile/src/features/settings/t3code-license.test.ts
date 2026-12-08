import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { T3_CODE_LICENSE } from './t3code-license';

test('the in-app T3 Code license matches the shipped notice', () => {
  const shipped = readFileSync(join(import.meta.dir, '../../../../../third-party-licenses/t3code.txt'), 'utf8');
  expect(shipped).toContain(T3_CODE_LICENSE);
});
